/// RFC 3492 Punycode, used to show internationalised host names in their
/// ASCII form in the link confirmation (SECURITY.md §4: look-alike hosts).
library;

const _base = 36, _tMin = 1, _tMax = 26, _skew = 38, _damp = 700, _initialBias = 72, _initialN = 128;

int _adapt(int delta, int numPoints, bool first) {
  delta = first ? delta ~/ _damp : delta >> 1;
  delta += delta ~/ numPoints;
  var k = 0;
  while (delta > ((_base - _tMin) * _tMax) >> 1) {
    delta ~/= _base - _tMin;
    k += _base;
  }
  return k + (((_base - _tMin + 1) * delta) ~/ (delta + _skew));
}

String _digit(int d) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);

String punycodeEncode(String input) {
  final cps = input.runes.toList();
  final out = StringBuffer();
  for (final c in cps) {
    if (c < 0x80) out.writeCharCode(c);
  }
  final b = out.length;
  var h = b;
  if (b > 0) out.write('-');
  var n = _initialN, delta = 0, bias = _initialBias;
  while (h < cps.length) {
    var m = 0x7fffffff;
    for (final c in cps) {
      if (c >= n && c < m) m = c;
    }
    delta += (m - n) * (h + 1);
    n = m;
    for (final c in cps) {
      if (c < n) delta++;
      if (c == n) {
        var q = delta;
        for (var k = _base;; k += _base) {
          final t = k <= bias ? _tMin : (k >= bias + _tMax ? _tMax : k - bias);
          if (q < t) break;
          out.write(_digit(t + (q - t) % (_base - t)));
          q = (q - t) ~/ (_base - t);
        }
        out.write(_digit(q));
        bias = _adapt(delta, h + 1, h == b);
        delta = 0;
        h++;
      }
    }
    delta++;
    n++;
  }
  return out.toString();
}

/// ASCII (IDNA-style) form of a host: each non-ASCII label becomes `xn--…`.
String asciiHost(String host) => host
    .toLowerCase()
    .split('.')
    .map((l) => l.runes.every((c) => c < 0x80) ? l : 'xn--${punycodeEncode(l)}')
    .join('.');
