# Compatibility Guarantees

## Purpose

A package can promise which of its paths later releases keep. The promises are written in a
guarantees file. [`bolt make`](make.md) checks the file against the package and embeds it in the
package, so that later releases can read the promises they must keep. `bolt make` does not check
later releases against the promises yet.

## Enabling the Check

Name the guarantees file in the `compatibility` section of the `bolt.json` file:

```
{
  "config": "com.rdkcentral.base.json",
  "bitbake": {
    "image": "base-bolt-image"
  },
  "compatibility": {
    "guarantees": "base.guarantees.json"
  }
}
```

- `guarantees` is the path of the guarantees file, relative to the `bolt.json` file. Naming it
  enables the check. Without it, `bolt make` does not check the package and does not embed a
  guarantees file.

The guarantees file is conventionally named `<target>.guarantees.json`.

## The Guarantees File

The guarantees file puts every path of the package content in one of three classes. For a package
built on dependencies, the content is only its own layer, not the paths the dependencies provide.

| Class      | Promise |
|------------|---------|
| `stable`   | The path stays, and its type, mode, symlink target, size and content do not change. This is the default for any path that no entry covers. |
| `mutable`  | The path stays. Its content or symlink target may change, and a file may become a symlink or the other way round. No other type change is allowed. Only a directory may change its mode. |
| `unstable` | No promise. The path may change, appear or disappear. |

Example:

```
{
  "stable": ["usr/share/base/schema.json"],
  "mutable": ["usr/bin/base-daemon", "usr/lib/libbase.so.0"],
  "unstable": ["usr/lib/libbase.so.0.*", "usr/share/base"]
}
```

All three lists are optional.

### Entries

- An entry is a path relative to the rootfs, without a leading or trailing `/`, and without
  empty, `.` or `..` components.
- An entry names a file, a symlink or a directory. A directory entry covers everything under it.
- The only pattern is a single `*` in the last name component, such as
  `usr/lib/libbase.so.0.*` or `usr/lib/lib*.so.1`. The `*` may be at the start, in the middle or
  at the end of the name. It is meant for names that may change with each version.
- The same entry may not be in two lists.

When several entries match a path, the deeper match wins. At equal depth an exact name beats a
pattern. So `usr/share/base/schema.json` in `stable` wins over the directory `usr/share/base` in
`unstable`.

Two patterns from different lists that match a path at the same depth are an error, unless an
exact name decides at that depth.

### Checks of the File

After the package is built, the guarantees file is checked against it:

- Every `stable` and `mutable` entry must match a path of the package.
- An `unstable` entry may match nothing. It can reserve room for names that later releases add.
- No path may be matched at the same depth by patterns from different lists.

### The Embedded Copy

`bolt make` adds the guarantees file to the package as `usr/share/bolt/guarantees.json`, with the
same lists in a fixed format. Later releases can read the promises from there. The `usr/share/bolt`
directory is reserved for bolt. It is not covered by the guarantees and is left out of every check.
The content of the package may not contain anything under it. `bolt make` fails if it does. If the
content has `usr` or `usr/share`, each must be a directory, because `bolt make` adds the file under
them. Otherwise the build fails when it creates the package image. If the content lacks `usr` or
`usr/share`, `bolt make` adds the directory, owned by root with mode 0755. The checks also leave
out `usr` and `usr/share` when nothing else is under them, because they cannot tell them from the
directories `bolt make` adds.

## Results

When a check fails, `bolt make` lists every problem, removes the package it built, and fails. Only
packages that pass are left behind.
