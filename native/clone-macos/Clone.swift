import Darwin

// No shell, no overwrite and no implicit full copy. Only unsupported cloning permits fallback.
func fail(_ code: Int32) -> Never {
    fputs(strerror(code), stderr)
    exit(1)
}

guard CommandLine.arguments.count == 3 else { fail(EINVAL) }
let input = open(CommandLine.arguments[1], O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
guard input >= 0 else { fail(errno) }
var attributes = stat()
guard fstat(input, &attributes) == 0 else { fail(errno) }
guard (attributes.st_mode & S_IFMT) == S_IFREG else { fail(EINVAL) }
if fclonefileat(input, AT_FDCWD, CommandLine.arguments[2], 0) != 0 {
    let code = errno
    if code == EXDEV || code == ENOTSUP || code == ENOSYS || code == EOPNOTSUPP { exit(75) }
    fail(code)
}
