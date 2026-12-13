/// Strict I-JSON parser (RFC 7493) for manifest.json.
///
/// Unlike `jsonDecode` it rejects duplicate object keys (different parsers
/// resolve them differently), lone surrogates, a byte-order mark and
/// nesting deeper than the configured limit.
library;

import 'dart:convert';

import 'issues.dart';

String decodeUtf8Strict(List<int> bytes) {
  if (bytes.length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf) {
    fatal('E010', 'manifest must not start with a BOM');
  }
  try {
    return const Utf8Decoder(allowMalformed: false).convert(bytes);
  } on FormatException {
    fatal('E010', 'manifest is not valid UTF-8');
  }
}

final _numRe = RegExp(r'-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?');
final _hex4 = RegExp(r'^[0-9A-Fa-f]{4}$');

bool _wellFormed(String s) {
  for (var i = 0; i < s.length; i++) {
    final c = s.codeUnitAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 >= s.length) return false;
      final d = s.codeUnitAt(i + 1);
      if (d < 0xdc00 || d > 0xdfff) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/// Parses [text]; objects become insertion-ordered `Map<String, Object?>`,
/// numbers become `int` (no fraction or exponent, safe range) or `double`.
Object? parseStrictJson(String text, [int maxDepth = 32]) {
  var i = 0;
  Never err(String msg) => fatal('E010', '$msg at offset $i');
  String? at(int k) => k < text.length ? text[k] : null;

  void ws() {
    while (i < text.length) {
      final c = text.codeUnitAt(i);
      if (c == 0x20 || c == 0x09 || c == 0x0a || c == 0x0d) {
        i++;
      } else {
        break;
      }
    }
  }

  String str() {
    i++; // opening quote
    final out = StringBuffer();
    for (;;) {
      if (i >= text.length) err('unterminated string');
      final c = text.codeUnitAt(i);
      if (c == 0x22) {
        i++;
        break;
      }
      if (c < 0x20) err('control character in string');
      if (c == 0x5c) {
        final e = at(i + 1);
        i += 2;
        switch (e) {
          case '"': out.write('"');
          case r'\': out.write(r'\');
          case '/': out.write('/');
          case 'b': out.write('\b');
          case 'f': out.write('\f');
          case 'n': out.write('\n');
          case 'r': out.write('\r');
          case 't': out.write('\t');
          case 'u':
            final hex = text.substring(i, i + 4 > text.length ? text.length : i + 4);
            if (!_hex4.hasMatch(hex)) err(r'bad \u escape');
            out.writeCharCode(int.parse(hex, radix: 16));
            i += 4;
          default:
            err('bad escape');
        }
      } else {
        out.writeCharCode(c);
        i++;
      }
    }
    final s = out.toString();
    if (!_wellFormed(s)) err('unpaired surrogate in string');
    return s;
  }

  num number() {
    final m = _numRe.matchAsPrefix(text, i);
    if (m == null) err('bad number');
    final s = m[0]!;
    i += s.length;
    if (m[2] == null && m[3] == null && s.length < 16) return int.parse(s);
    final v = double.parse(s);
    if (!v.isFinite) err('number out of range');
    return v;
  }

  Object? value(int depth) {
    if (depth > maxDepth) err('nesting deeper than $maxDepth');
    ws();
    final c = at(i);
    if (c == '{') {
      i++;
      final obj = <String, Object?>{};
      ws();
      if (at(i) == '}') {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (at(i) != '"') err('expected object key');
        final k = str();
        if (obj.containsKey(k)) err('duplicate key ${jsonEncode(k)}');
        ws();
        if (at(i) != ':') err("expected ':'");
        i++;
        obj[k] = value(depth + 1);
        ws();
        if (at(i) == ',') {
          i++;
          continue;
        }
        if (at(i) == '}') {
          i++;
          return obj;
        }
        err("expected ',' or '}'");
      }
    }
    if (c == '[') {
      i++;
      final arr = <Object?>[];
      ws();
      if (at(i) == ']') {
        i++;
        return arr;
      }
      for (;;) {
        arr.add(value(depth + 1));
        ws();
        if (at(i) == ',') {
          i++;
          continue;
        }
        if (at(i) == ']') {
          i++;
          return arr;
        }
        err("expected ',' or ']'");
      }
    }
    if (c == '"') return str();
    if (c == '-' || (c != null && c.compareTo('0') >= 0 && c.compareTo('9') <= 0)) return number();
    if (text.startsWith('true', i)) {
      i += 4;
      return true;
    }
    if (text.startsWith('false', i)) {
      i += 5;
      return false;
    }
    if (text.startsWith('null', i)) {
      i += 4;
      return null;
    }
    err('unexpected character');
  }

  final result = value(1);
  ws();
  if (i != text.length) err('trailing characters after JSON value');
  return result;
}
