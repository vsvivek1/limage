/// Strict reader and writer for the LIMG ZIP Profile (SPECIFICATION.md §4).
///
/// The reader rejects every ZIP feature the profile forbids instead of
/// trying to recover, because lenient ZIP parsing is how parser
/// differentials become exploits. It never writes anything to disk.
library;

import 'dart:convert';
import 'dart:io' show RawZLibFilter, ZLibEncoder;
import 'dart:typed_data';

import 'crc32.dart';
import 'issues.dart';
import 'limits.dart';

const _sigLocal = 0x04034b50;
const _sigCentral = 0x02014b50;
const _sigEocd = 0x06054b50;
const _localHeader = 30;
const _centralHeader = 46;
const _eocdSize = 22;

/// Entry-name grammar from SPECIFICATION.md §4.3.
final entryNameRe = RegExp(
    r'^[A-Za-z0-9][A-Za-z0-9._-]{0,99}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}){0,7}$');

class ZipEntry {
  ZipEntry(this.name, this.method, this.crc32, this.compressedSize, this.size, this.dataOffset);
  final String name;
  final int method;
  final int crc32;
  final int compressedSize;
  final int size;
  int dataOffset;
  int localExtraLength = 0;
}

class StrictZip {
  StrictZip._(this._file, this.entries)
      : byName = {for (final e in entries) e.name: e};

  final Uint8List _file;
  final List<ZipEntry> entries;
  final Map<String, ZipEntry> byName;

  /// The entry's bytes after bounded inflate and CRC check.
  Uint8List read(String name) {
    final e = byName[name];
    if (e == null) fatal('E020', 'entry not found', name);
    final raw = Uint8List.sublistView(_file, e.dataOffset, e.dataOffset + e.compressedSize);
    final Uint8List data;
    if (e.method == 0) {
      data = raw;
    } else {
      data = _inflateBounded(raw, e.size, name);
    }
    if (crc32(data) != e.crc32) fatal('E006', 'CRC-32 mismatch', name);
    return data;
  }
}

/// Raw DEFLATE decode that stops as soon as output exceeds [size], so an
/// entry that lies about its size cannot exhaust memory.
Uint8List _inflateBounded(Uint8List raw, int size, String name) {
  final out = BytesBuilder(copy: false);
  try {
    final f = RawZLibFilter.inflateFilter(raw: true);
    f.process(raw, 0, raw.length);
    List<int>? chunk;
    while ((chunk = f.processed(flush: false)) != null) {
      out.add(chunk!);
      if (out.length > size) fatal('E006', 'decompressed size does not match header', name);
    }
    while ((chunk = f.processed(flush: true, end: true)) != null) {
      out.add(chunk!);
      if (out.length > size) fatal('E006', 'decompressed size does not match header', name);
    }
  } on FatalIssue {
    rethrow;
  } catch (_) {
    fatal('E006', 'corrupt DEFLATE data', name);
  }
  if (out.length != size) fatal('E006', 'decompressed size does not match header', name);
  return out.takeBytes();
}

int _u16(Uint8List b, int o) => b[o] | (b[o + 1] << 8);
int _u32(Uint8List b, int o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) & 0xffffffff;

String? _ascii(Uint8List b) {
  for (final c in b) {
    if (c < 0x20 || c > 0x7e) return null;
  }
  return String.fromCharCodes(b);
}

const _forbiddenExtra = {
  0x0001: 'ZIP64 extra field',
  0x0017: 'strong encryption extra field',
  0x9901: 'AES encryption extra field',
};

void _checkExtra(Uint8List extra, String name) {
  var o = 0;
  while (o + 4 <= extra.length) {
    final id = _u16(extra, o);
    final len = _u16(extra, o + 2);
    final what = _forbiddenExtra[id];
    if (what != null) fatal('E004', '$what is not allowed', name);
    o += 4 + len;
  }
  if (o != extra.length) fatal('E004', 'malformed extra field', name);
}

Uint8List _sub(Uint8List b, int start, int end) => Uint8List.sublistView(b, start, end);

StrictZip readStrictZip(Uint8List file, [Limits limits = defaultLimits]) {
  if (file.length > limits.maxFileBytes) fatal('E007', 'file larger than ${limits.maxFileBytes} bytes');
  if (file.length < _localHeader + _eocdSize || _u32(file, 0) != _sigLocal) {
    fatal('E001', 'not a ZIP file (no local file header at offset 0)');
  }

  // EOCD must be the last 22 bytes: empty archive comment, no trailing data.
  final eocd = file.length - _eocdSize;
  if (_u32(file, eocd) != _sigEocd) {
    fatal('E004', 'end-of-central-directory record is not the last 22 bytes (comment or trailing data)');
  }
  final diskNo = _u16(file, eocd + 4);
  final cdDisk = _u16(file, eocd + 6);
  final entriesOnDisk = _u16(file, eocd + 8);
  final totalEntries = _u16(file, eocd + 10);
  final cdSize = _u32(file, eocd + 12);
  final cdOffset = _u32(file, eocd + 16);
  if (diskNo != 0 || cdDisk != 0 || entriesOnDisk != totalEntries) fatal('E004', 'multi-disk archives are not allowed');
  if (totalEntries == 0xffff || cdSize == 0xffffffff || cdOffset == 0xffffffff) fatal('E004', 'ZIP64 is not allowed');
  if (cdOffset + cdSize != eocd) fatal('E004', 'central directory does not end at the EOCD record');
  if (totalEntries > limits.maxEntries) fatal('E007', 'more than ${limits.maxEntries} entries');

  final entries = <ZipEntry>[];
  final seenLower = <String>{};
  var total = 0;
  var p = cdOffset;
  for (var i = 0; i < totalEntries; i++) {
    if (p + _centralHeader > eocd || _u32(file, p) != _sigCentral) fatal('E004', 'malformed central directory');
    final flags = _u16(file, p + 8);
    final method = _u16(file, p + 10);
    final crc = _u32(file, p + 16);
    final csize = _u32(file, p + 20);
    final usize = _u32(file, p + 24);
    final nameLen = _u16(file, p + 28);
    final extraLen = _u16(file, p + 30);
    final commentLen = _u16(file, p + 32);
    final diskStart = _u16(file, p + 34);
    final localOffset = _u32(file, p + 42);
    final end = p + _centralHeader + nameLen + extraLen + commentLen;
    if (end > eocd) fatal('E004', 'central directory entry overruns the directory');
    final name = _ascii(_sub(file, p + _centralHeader, p + _centralHeader + nameLen));
    final where = name ?? 'entry #$i';

    if (flags & 0x0001 != 0 || flags & 0x0040 != 0 || flags & 0x2000 != 0) fatal('E004', 'encrypted entries are not allowed', where);
    if (flags & 0x0008 != 0) fatal('E004', 'data descriptors are not allowed', where);
    if (method != 0 && method != 8) fatal('E004', 'compression method $method is not allowed', where);
    if (csize == 0xffffffff || usize == 0xffffffff || localOffset == 0xffffffff) fatal('E004', 'ZIP64 is not allowed', where);
    if (diskStart != 0) fatal('E004', 'multi-disk archives are not allowed', where);
    _checkExtra(_sub(file, p + _centralHeader + nameLen, p + _centralHeader + nameLen + extraLen), where);

    if (name != null && name.endsWith('/')) fatal('E004', 'directory entries are not allowed', where);
    if (name == null || nameLen > 255 || !entryNameRe.hasMatch(name)) fatal('E005', 'invalid entry name', where);
    final lower = name.toLowerCase();
    if (!seenLower.add(lower)) fatal('E005', 'duplicate entry name (case-insensitive)', where);

    if (usize > limits.maxEntryUncompressed) fatal('E007', 'entry too large', where);
    total += usize;
    if (total > limits.maxTotalUncompressed) fatal('E007', 'total uncompressed size too large');
    if (method == 8 && usize > (csize > 1 ? csize : 1) * limits.maxDeflateRatio) fatal('E007', 'compression ratio too high', where);
    if (method == 0 && csize != usize) fatal('E004', 'stored entry with different sizes', where);

    entries.add(ZipEntry(name, method, crc, csize, usize, localOffset));
    p = end;
  }
  if (p != eocd) fatal('E004', 'central directory size does not match its entries');

  if (entries.isEmpty || entries[0].name != 'mimetype') fatal('E002', "first entry must be 'mimetype'");
  if (entries.length < 2 || entries[1].name != 'manifest.json') fatal('E003', "second entry must be 'manifest.json'");

  // Local headers: contiguous, in central-directory order, matching.
  var expected = 0;
  for (final e in entries) {
    final lo = e.dataOffset;
    if (lo != expected) fatal('E004', 'entries overlap, are out of order, or have gaps', e.name);
    if (lo + _localHeader > cdOffset || _u32(file, lo) != _sigLocal) fatal('E004', 'missing local file header', e.name);
    final lflags = _u16(file, lo + 6);
    final lmethod = _u16(file, lo + 8);
    final lcrc = _u32(file, lo + 14);
    final lcsize = _u32(file, lo + 18);
    final lusize = _u32(file, lo + 22);
    final lnameLen = _u16(file, lo + 26);
    final lextraLen = _u16(file, lo + 28);
    if (lo + _localHeader + lnameLen + lextraLen > cdOffset) fatal('E004', 'local header overruns the central directory', e.name);
    final lname = _ascii(_sub(file, lo + _localHeader, lo + _localHeader + lnameLen));
    if (lflags & 0x0009 != 0 || lflags & 0x0040 != 0) fatal('E004', 'local header uses encryption or data descriptor', e.name);
    if (lname != e.name || lmethod != e.method || lcrc != e.crc32 || lcsize != e.compressedSize || lusize != e.size) {
      fatal('E004', 'local header does not match central directory', e.name);
    }
    _checkExtra(_sub(file, lo + _localHeader + lnameLen, lo + _localHeader + lnameLen + lextraLen), e.name);
    e.localExtraLength = lextraLen;
    e.dataOffset = lo + _localHeader + lnameLen + lextraLen;
    expected = e.dataOffset + e.compressedSize;
    if (expected > cdOffset) fatal('E004', 'entry data overruns the central directory', e.name);
  }
  if (expected != cdOffset) fatal('E004', 'unexplained bytes before the central directory');

  final zip = StrictZip._(file, entries);
  final first = entries[0];
  if (first.method != 0 || first.localExtraLength != 0) fatal('E002', "'mimetype' must be stored with no extra field");
  if (_ascii(zip.read('mimetype')) != limgMimetype) fatal('E002', "'mimetype' must contain exactly $limgMimetype");
  return zip;
}

class ZipInput {
  const ZipInput(this.name, this.data, {this.deflate = false});
  final String name;
  final Uint8List data;
  final bool deflate;
}

/// Writes a profile-conforming ZIP. Entries are written in the order given;
/// callers put `mimetype` first and `manifest.json` second. Timestamps are
/// fixed (1980-01-01) so output is reproducible.
Uint8List writeStrictZip(List<ZipInput> inputs) {
  final out = BytesBuilder(copy: false);
  final central = BytesBuilder(copy: false);
  var offset = 0;
  const dosDate = (0 << 9) | (1 << 5) | 1;
  for (final input in inputs) {
    if (!entryNameRe.hasMatch(input.name)) throw ArgumentError('invalid entry name: ${input.name}');
    final name = ascii.encode(input.name);
    final method = input.deflate ? 8 : 0;
    final body = input.deflate
        ? Uint8List.fromList(ZLibEncoder(raw: true, level: 6).convert(input.data))
        : input.data;
    final crc = crc32(input.data);
    final local = ByteData(_localHeader);
    local
      ..setUint32(0, _sigLocal, Endian.little)
      ..setUint16(4, method != 0 ? 20 : 10, Endian.little)
      ..setUint16(6, 0x0800, Endian.little)
      ..setUint16(8, method, Endian.little)
      ..setUint16(10, 0, Endian.little)
      ..setUint16(12, dosDate, Endian.little)
      ..setUint32(14, crc, Endian.little)
      ..setUint32(18, body.length, Endian.little)
      ..setUint32(22, input.data.length, Endian.little)
      ..setUint16(26, name.length, Endian.little)
      ..setUint16(28, 0, Endian.little);
    final cd = ByteData(_centralHeader);
    cd
      ..setUint32(0, _sigCentral, Endian.little)
      ..setUint16(4, 20, Endian.little)
      ..setUint16(6, method != 0 ? 20 : 10, Endian.little)
      ..setUint16(8, 0x0800, Endian.little)
      ..setUint16(10, method, Endian.little)
      ..setUint16(12, 0, Endian.little)
      ..setUint16(14, dosDate, Endian.little)
      ..setUint32(16, crc, Endian.little)
      ..setUint32(20, body.length, Endian.little)
      ..setUint32(24, input.data.length, Endian.little)
      ..setUint16(28, name.length, Endian.little)
      ..setUint32(42, offset, Endian.little);
    out
      ..add(local.buffer.asUint8List())
      ..add(name)
      ..add(body);
    central
      ..add(cd.buffer.asUint8List())
      ..add(name);
    offset += _localHeader + name.length + body.length;
  }
  final cdBytes = central.takeBytes();
  final eocd = ByteData(_eocdSize)
    ..setUint32(0, _sigEocd, Endian.little)
    ..setUint16(8, inputs.length, Endian.little)
    ..setUint16(10, inputs.length, Endian.little)
    ..setUint32(12, cdBytes.length, Endian.little)
    ..setUint32(16, offset, Endian.little);
  out
    ..add(cdBytes)
    ..add(eocd.buffer.asUint8List());
  return out.takeBytes();
}
