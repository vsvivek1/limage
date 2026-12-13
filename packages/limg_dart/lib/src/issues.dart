/// Validation codes from SPECIFICATION.md section 11. E = error, W = warning.
class Issue {
  const Issue(this.code, this.message, [this.where]);

  final String code;
  final String message;

  /// JSON pointer into the manifest, or a ZIP entry name, when known.
  final String? where;

  bool get isError => code.startsWith('E');

  @override
  String toString() => '$code $message${where == null ? '' : ' ($where)'}';
}

/// Thrown internally to stop processing at a fatal container-level error.
class FatalIssue implements Exception {
  const FatalIssue(this.issue);
  final Issue issue;
  @override
  String toString() => issue.toString();
}

Never fatal(String code, String message, [String? where]) =>
    throw FatalIssue(Issue(code, message, where));
