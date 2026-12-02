(function publishBookshellRelease(root) {
  const release = Object.freeze({
    version: "2026-12-02-nutrition2",
    build: "nutrition2",
    releasedAt: "2026-12-02",
    cachePrefix: "bookshell-",
  });

  root.__BOOKSHELL_RELEASE__ = release;
})(globalThis);
