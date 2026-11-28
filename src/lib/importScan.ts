import type { ParsedRequirement } from './types.ts'
import { mapImportToPyPI } from './importMap.ts'

// Python 3.6 base stdlib set
const STDLIB_36 = new Set([
  'abc', 'ast', 'asyncio', 'atexit', 'base64', 'binascii', 'builtins', 'calendar',
  'cgi', 'cgitb', 'chunk', 'cmath', 'cmd', 'code', 'codecs', 'codeop', 'colorsys',
  'compileall', 'concurrent', 'configparser', 'contextlib', 'copy', 'copyreg', 'cProfile',
  'csv', 'ctypes', 'curses', 'datetime', 'dbm', 'decimal', 'difflib', 'dis', 'doctest',
  'email', 'encodings', 'enum', 'errno', 'faulthandler', 'fcntl', 'filecmp', 'fileinput',
  'fnmatch', 'fractions', 'ftplib', 'functools', 'gc', 'getopt', 'getpass', 'gettext',
  'glob', 'grp', 'gzip', 'hashlib', 'heapq', 'hmac', 'html', 'http', 'idlelib', 'imaplib',
  'importlib', 'inspect', 'io', 'ipaddress', 'itertools', 'json', 'keyword', 'lib2to3',
  'linecache', 'locale', 'logging', 'lzma', 'mailbox', 'mailcap', 'marshal', 'math',
  'mimetypes', 'mmap', 'modulefinder', 'multiprocessing', 'netrc', 'nis', 'nntplib',
  'numbers', 'operator', 'optparse', 'os', 'ossaudiodev', 'pathlib', 'pdb', 'pickle',
  'pickletools', 'pipes', 'pkgutil', 'platform', 'plistlib', 'poplib', 'posix',
  'posixpath', 'pprint', 'profile', 'pstats', 'pty', 'pwd', 'py_compile', 'pyclbr',
  'pydoc', 'queue', 'quopri', 'random', 're', 'readline', 'reprlib', 'resource',
  'rlcompleter', 'runpy', 'sched', 'secrets', 'select', 'selectors', 'shelve', 'shlex',
  'shutil', 'signal', 'site', 'smtpd', 'smtplib', 'sndhdr', 'socket', 'socketserver',
  'spwd', 'sqlite3', 'sre_compile', 'sre_constants', 'sre_parse', 'ssl', 'stat',
  'statistics', 'string', 'stringprep', 'struct', 'subprocess', 'sunau', 'symtable',
  'sys', 'sysconfig', 'syslog', 'tabnanny', 'tarfile', 'telnetlib', 'tempfile', 'termios',
  'test', 'textwrap', 'threading', 'time', 'timeit', 'tkinter', 'token', 'tokenize',
  'trace', 'traceback', 'tracemalloc', 'tty', 'turtle', 'turtledemo', 'types', 'typing',
  'unicodedata', 'unittest', 'urllib', 'uu', 'uuid', 'venv', 'warnings', 'wave',
  'weakref', 'webbrowser', 'wsgiref', 'xdrlib', 'xml', 'xmlrpc', 'zipapp', 'zipfile',
  'zipimport', 'zlib', '_thread',
])

// Per-version additions
const STDLIB_37_ADDITIONS = new Set(['dataclasses', 'contextvars'])
const STDLIB_39_ADDITIONS = new Set(['zoneinfo', 'graphlib'])
const STDLIB_311_ADDITIONS = new Set(['tomllib'])

// Python 2.7 stdlib set (key differences from 3.x)
const STDLIB_27 = new Set([
  'abc', 'anydbm', 'ast', 'atexit', 'base64', 'BaseHTTPServer', 'binascii', 'bz2',
  'calendar', 'cgi', 'cgitb', 'chunk', 'cmath', 'cmd', 'code', 'codecs', 'codeop',
  'collections', 'colorsys', 'commands', 'compileall', 'compiler', 'copy', 'copyreg',
  'cPickle', 'cProfile', 'cStringIO', 'csv', 'ctypes', 'curses', 'datetime', 'dbm',
  'decimal', 'difflib', 'dircache', 'dis', 'doctest', 'dummy_thread', 'email',
  'encodings', 'errno', 'exceptions', 'fcntl', 'filecmp', 'fileinput', 'fnmatch',
  'fractions', 'ftplib', 'functools', 'future_builtins', 'gc', 'getopt', 'getpass',
  'gettext', 'glob', 'grp', 'gzip', 'hashlib', 'heapq', 'hmac', 'htmlentitydefs',
  'htmllib', 'HTMLParser', 'httplib', 'imaplib', 'inspect', 'io', 'itertools',
  'json', 'keyword', 'lib2to3', 'linecache', 'locale', 'logging', 'mailbox', 'mailcap',
  'marshal', 'math', 'md5', 'mimetypes', 'mmap', 'modulefinder', 'multifile',
  'multiprocessing', 'mutex', 'netrc', 'new', 'nis', 'nntplib', 'numbers', 'operator',
  'optparse', 'os', 'ossaudiodev', 'pdb', 'pickle', 'pickletools', 'pipes', 'pkgutil',
  'platform', 'plistlib', 'poplib', 'posix', 'posixpath', 'pprint', 'profile', 'pstats',
  'pty', 'pwd', 'py_compile', 'pyclbr', 'pydoc', 'Queue', 'quopri', 'random', 're',
  'readline', 'reprlib', 'repr', 'resource', 'rlcompleter', 'robotparser', 'runpy',
  'sched', 'select', 'sets', 'shelve', 'shlex', 'shutil', 'signal', 'site',
  'smtpd', 'smtplib', 'sndhdr', 'socket', 'SocketServer', 'sqlite3', 'sre_compile',
  'sre_constants', 'sre_parse', 'ssl', 'stat', 'statvfs', 'string', 'StringIO',
  'stringprep', 'struct', 'subprocess', 'sunau', 'symbol', 'symtable', 'sys',
  'sysconfig', 'syslog', 'tabnanny', 'tarfile', 'telnetlib', 'tempfile', 'termios',
  'test', 'textwrap', 'thread', 'threading', 'time', 'timeit', 'Tkinter', 'token',
  'tokenize', 'trace', 'traceback', 'tty', 'turtle', 'types', 'unicodedata', 'unittest',
  'urllib', 'urllib2', 'urlparse', 'uu', 'uuid', 'UserDict', 'UserList', 'UserString',
  'warnings', 'wave', 'weakref', 'webbrowser', 'whichdb', 'wsgiref', 'xdrlib', 'xml',
  'xmlrpc', 'zipfile', 'zipimport', 'zlib', '_thread',
])

export function getStdlibForVersion(pythonVersion: string): Set<string> {
  if (pythonVersion.startsWith('2.')) return STDLIB_27

  const [, minor] = pythonVersion.split('.').map(Number)
  const minorNum = minor ?? 6

  const stdlib = new Set(STDLIB_36)

  if (minorNum >= 7) {
    for (const m of STDLIB_37_ADDITIONS) stdlib.add(m)
  }
  if (minorNum >= 9) {
    for (const m of STDLIB_39_ADDITIONS) stdlib.add(m)
  }
  if (minorNum >= 11) {
    for (const m of STDLIB_311_ADDITIONS) stdlib.add(m)
  }

  return stdlib
}

const IMPORT_RE = /^(?:import|from)\s+([A-Za-z_][A-Za-z0-9_.]*)/

/**
 * Extract top-level import names from Python source text.
 */
export function extractImports(source: string): string[] {
  const names = new Set<string>()
  for (const line of source.split('\n')) {
    const trimmed = line.trim()
    const m = IMPORT_RE.exec(trimmed)
    if (!m) continue
    // Take only root module name
    const root = m[1]!.split('.')[0]!
    if (root) names.add(root)
  }
  return [...names]
}

/**
 * Scan Python import statements from multiple file contents,
 * filter out stdlib for the given Python version, and map to PyPI names.
 */
export function scanImports(
  fileContents: string[],
  pythonVersion: string,
): ParsedRequirement[] {
  const stdlib = getStdlibForVersion(pythonVersion)
  const allImports = new Set<string>()

  for (const content of fileContents) {
    for (const name of extractImports(content)) {
      allImports.add(name)
    }
  }

  const results: ParsedRequirement[] = []
  for (const importName of allImports) {
    if (stdlib.has(importName)) continue
    const pypiName = mapImportToPyPI(importName)
    results.push({ name: pypiName, specifier: null, source: 'import-scan' })
  }

  return results
}
