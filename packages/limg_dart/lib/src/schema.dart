/// A small JSON Schema 2020-12 evaluator covering exactly the keywords
/// FORMAT_SCHEMA.json uses. Formats are not validated (dates are checked
/// separately), matching the TypeScript build (AJV, validateFormats: false).
///
/// Like AJV with `allErrors`, it collects every failure with its instance
/// path and keyword, so error codes can be mapped the same way.
library;

import 'dart:convert';

import 'format_schema.g.dart';

class SchemaError {
  const SchemaError(this.path, this.keyword, this.message, [this.missingProperty]);
  final String path;
  final String keyword;
  final String message;
  final String? missingProperty;
  @override
  String toString() => '${path.isEmpty ? '/' : path} $keyword: $message';
}

const _handled = {
  r'$schema', r'$id', r'$defs', r'$ref', 'title', 'description', 'format',
  'type', 'properties', 'required', 'additionalProperties', 'propertyNames',
  'enum', 'const', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum',
  'exclusiveMinimum', 'items', 'prefixItems', 'minItems', 'maxItems',
  'uniqueItems', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else',
};

class JsonSchema {
  JsonSchema(this.root) {
    _checkKeywords(root);
  }

  factory JsonSchema.format() => JsonSchema(jsonDecode(formatSchemaJson) as Map<String, Object?>);

  final Map<String, Object?> root;
  final _regex = <String, RegExp>{};

  /// Fails loudly if the schema uses a keyword this evaluator ignores.
  static void _checkKeywords(Object? s) {
    if (s is Map<String, Object?>) {
      for (final k in s.keys) {
        if (!_handled.contains(k)) throw UnsupportedError('schema keyword $k');
      }
      for (final e in s.entries) {
        if (e.key == 'properties' || e.key == r'$defs') {
          (e.value as Map).values.forEach(_checkKeywords);
        } else if (e.key != 'enum' && e.key != 'const') {
          _checkKeywords(e.value);
        }
      }
    } else if (s is List) {
      s.forEach(_checkKeywords);
    }
  }

  List<SchemaError> validate(Object? instance) {
    final out = <SchemaError>[];
    _eval(root, instance, '', out);
    return out;
  }

  Map<String, Object?> _resolve(String ref) {
    if (!ref.startsWith('#/')) throw UnsupportedError('ref $ref');
    Object? node = root;
    for (final part in ref.substring(2).split('/')) {
      node = (node as Map)[part.replaceAll('~1', '/').replaceAll('~0', '~')];
    }
    return node as Map<String, Object?>;
  }

  static bool _isInt(Object? v) => v is int || (v is double && v.isFinite && v == v.truncateToDouble());

  static bool _type(String t, Object? v) => switch (t) {
        'string' => v is String,
        'number' => v is num,
        'integer' => _isInt(v),
        'object' => v is Map,
        'array' => v is List,
        'boolean' => v is bool,
        'null' => v == null,
        _ => false,
      };

  static bool deepEqual(Object? a, Object? b) {
    if (a is num && b is num) return a == b;
    if (a is List && b is List) {
      if (a.length != b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!deepEqual(a[i], b[i])) return false;
      }
      return true;
    }
    if (a is Map && b is Map) {
      if (a.length != b.length) return false;
      for (final k in a.keys) {
        if (!b.containsKey(k) || !deepEqual(a[k], b[k])) return false;
      }
      return true;
    }
    return a == b;
  }

  static String _esc(String k) => k.replaceAll('~', '~0').replaceAll('/', '~1');

  bool _valid(Object? schema, Object? v, String path) {
    final tmp = <SchemaError>[];
    _eval(schema, v, path, tmp);
    return tmp.isEmpty;
  }

  void _eval(Object? schemaNode, Object? v, String path, List<SchemaError> out) {
    if (schemaNode == true) return;
    if (schemaNode == false) {
      out.add(SchemaError(path, 'false schema', 'boolean schema is false'));
      return;
    }
    final s = schemaNode as Map<String, Object?>;
    void err(String kw, String msg, [String? missing]) => out.add(SchemaError(path, kw, msg, missing));

    if (s[r'$ref'] case final String ref) _eval(_resolve(ref), v, path, out);

    if (s['type'] case final Object t) {
      final types = t is List ? t.cast<String>() : [t as String];
      if (!types.any((x) => _type(x, v))) {
        err('type', 'must be ${types.join(' or ')}');
        return; // AJV stops other keywords of this schema when the type is wrong
      }
    }
    if (s.containsKey('const') && !deepEqual(s['const'], v)) err('const', 'must be equal to constant');
    if (s['enum'] case final List e when !e.any((x) => deepEqual(x, v))) err('enum', 'must be one of the allowed values');

    if (v is String) {
      final len = v.runes.length;
      if (s['minLength'] case final num n when len < n) err('minLength', 'must have at least $n characters');
      if (s['maxLength'] case final num n when len > n) err('maxLength', 'must have at most $n characters');
      if (s['pattern'] case final String p) {
        final re = _regex.putIfAbsent(p, () => RegExp(p, unicode: true));
        if (!re.hasMatch(v)) err('pattern', 'must match pattern "$p"');
      }
    }
    if (v is num) {
      if (s['minimum'] case final num n when v < n) err('minimum', 'must be >= $n');
      if (s['maximum'] case final num n when v > n) err('maximum', 'must be <= $n');
      if (s['exclusiveMinimum'] case final num n when v <= n) err('exclusiveMinimum', 'must be > $n');
    }
    if (v is List) {
      if (s['minItems'] case final num n when v.length < n) err('minItems', 'must have at least $n items');
      if (s['maxItems'] case final num n when v.length > n) err('maxItems', 'must have at most $n items');
      var start = 0;
      if (s['prefixItems'] case final List pre) {
        for (var i = 0; i < pre.length && i < v.length; i++) {
          _eval(pre[i], v[i], '$path/$i', out);
        }
        start = pre.length;
      }
      if (s.containsKey('items')) {
        for (var i = start; i < v.length; i++) {
          _eval(s['items'], v[i], '$path/$i', out);
        }
      }
      if (s['uniqueItems'] == true) {
        outer:
        for (var i = 0; i < v.length; i++) {
          for (var j = i + 1; j < v.length; j++) {
            if (deepEqual(v[i], v[j])) {
              err('uniqueItems', 'must not have duplicate items ($j and $i)');
              break outer;
            }
          }
        }
      }
    }
    if (v is Map<String, Object?>) {
      if (s['required'] case final List req) {
        for (final k in req.cast<String>()) {
          if (!v.containsKey(k)) err('required', "must have required property '$k'", k);
        }
      }
      final props = (s['properties'] as Map<String, Object?>?) ?? const {};
      for (final e in props.entries) {
        if (v.containsKey(e.key)) _eval(e.value, v[e.key], '$path/${_esc(e.key)}', out);
      }
      if (s.containsKey('additionalProperties')) {
        for (final k in v.keys) {
          if (!props.containsKey(k)) {
            if (s['additionalProperties'] == false) {
              err('additionalProperties', 'must NOT have additional property $k');
            } else {
              _eval(s['additionalProperties'], v[k], '$path/${_esc(k)}', out);
            }
          }
        }
      }
      if (s['propertyNames'] case final Object pn) {
        for (final k in v.keys) {
          _eval(pn, k, path, out);
        }
      }
    }

    if (s['allOf'] case final List all) {
      final before = out.length;
      for (final sub in all) {
        _eval(sub, v, path, out);
      }
      if (out.length > before) err('allOf', 'must match all schemas');
    }
    if (s['anyOf'] case final List any) {
      final branch = <SchemaError>[];
      var ok = false;
      for (final sub in any) {
        final tmp = <SchemaError>[];
        _eval(sub, v, path, tmp);
        if (tmp.isEmpty) {
          ok = true;
          break;
        }
        branch.addAll(tmp);
      }
      if (!ok) {
        out.addAll(branch);
        err('anyOf', 'must match a schema in anyOf');
      }
    }
    if (s['oneOf'] case final List one) {
      final branch = <SchemaError>[];
      var passing = 0;
      for (final sub in one) {
        final tmp = <SchemaError>[];
        _eval(sub, v, path, tmp);
        if (tmp.isEmpty) {
          passing++;
        } else {
          branch.addAll(tmp);
        }
      }
      if (passing == 0) out.addAll(branch);
      if (passing != 1) err('oneOf', 'must match exactly one schema in oneOf');
    }
    if (s.containsKey('not') && _valid(s['not'], v, path)) err('not', 'must NOT be valid');
    if (s.containsKey('if')) {
      final cond = _valid(s['if'], v, path);
      final branch = cond ? s['then'] : s['else'];
      if (branch != null) {
        final before = out.length;
        _eval(branch, v, path, out);
        if (out.length > before) err('if', 'must match "${cond ? 'then' : 'else'}" schema');
      }
    }
  }
}
