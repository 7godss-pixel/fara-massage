(function (root) {
  'use strict';

  function same(left, right) {
    function canonical(value) {
      if (Array.isArray(value)) return value.map(canonical);
      if (value && typeof value === 'object') {
        return Object.keys(value).sort().reduce(function (result, key) {
          result[key] = canonical(value[key]);
          return result;
        }, {});
      }
      return value;
    }
    return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
  }

  function keyFor(kind, item) {
    if (kind === 'appts' || kind === 'pk') return item && item.id;
    if (kind === 'contacts') return item && JSON.stringify([item.n || '', item.p || '']);
    return typeof item === 'string' ? item : null;
  }

  function mapItems(kind, list) {
    if (!Array.isArray(list)) throw new Error('invalid-state');
    var result = new Map();
    list.forEach(function (item) {
      var key = keyFor(kind, item);
      if (!key || result.has(key)) throw new Error('ambiguous-record');
      result.set(key, item);
    });
    return result;
  }

  function mergeList(kind, base, local, remote) {
    var before = mapItems(kind, base);
    var mine = mapItems(kind, local);
    var theirs = mapItems(kind, remote);
    var keys = new Set(Array.from(before.keys()).concat(Array.from(mine.keys())));
    keys.forEach(function (key) {
      var original = before.get(key);
      var edited = mine.get(key);
      var current = theirs.get(key);
      if (same(original, edited)) return;
      if (!same(original, current) && !same(edited, current)) throw new Error('conflict');
      if (mine.has(key)) theirs.set(key, edited);
      else theirs.delete(key);
    });
    return Array.from(theirs.values());
  }

  function mergeState(base, local, remote) {
    var result = {};
    ['appts', 'pk', 'svcs', 'groups', 'contacts'].forEach(function (kind) {
      result[kind] = mergeList(kind, base[kind], local[kind], remote[kind]);
    });
    return result;
  }

  root.mergeFaraState = mergeState;
})(typeof globalThis === 'object' ? globalThis : window);
