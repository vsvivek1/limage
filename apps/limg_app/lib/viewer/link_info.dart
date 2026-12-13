import '../util/punycode.dart';

enum LinkKind { web, email, phone }

/// What the confirmation sheet shows for a link (SECURITY.md §4).
class LinkInfo {
  const LinkInfo(this.kind, this.display, {this.host, this.unicodeHost, this.insecure = false});
  final LinkKind kind;

  /// Full URL, address or number, exactly what will be opened.
  final String display;

  /// Host in ASCII (Punycode) form for web links.
  final String? host;

  /// The host as written, when it differs from [host] (non-ASCII letters).
  final String? unicodeHost;
  final bool insecure;

  static LinkInfo describe(String url) {
    final u = Uri.parse(url);
    switch (u.scheme.toLowerCase()) {
      case 'mailto':
        return LinkInfo(LinkKind.email, Uri.decodeComponent(u.path));
      case 'tel':
        return LinkInfo(LinkKind.phone, Uri.decodeComponent(u.path));
      default:
        final unicode = Uri.decodeComponent(u.host);
        final ascii = asciiHost(unicode);
        final shown = u.replace(host: ascii).toString();
        return LinkInfo(LinkKind.web, shown,
            host: ascii, unicodeHost: ascii == unicode.toLowerCase() ? null : unicode, insecure: u.scheme.toLowerCase() == 'http');
    }
  }
}
