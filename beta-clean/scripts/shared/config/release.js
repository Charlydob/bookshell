(function publishBookshellRelease(root) {
  const release = Object.freeze({
    version: "2026-12-04-audit1",
    build: "audit1",
    releasedAt: "2026-12-04",
    cachePrefix: "bookshell-",
  });

  root.__BOOKSHELL_RELEASE__ = release;
})(globalThis);
