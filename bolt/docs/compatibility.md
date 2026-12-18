# Compatibility Guarantees

## Purpose

A package can promise which of its paths later releases keep. The promises are written in a
guarantees file. [`bolt make`](make.md) checks each development build against the release it is
based on, so the release that follows never breaks what an earlier release promised.

The check follows [semver](https://semver.org). Patch and minor releases must keep the promises.
A release that starts a new range (a new major version, or a new minor version of a `0.x`
package) may change anything.

The promises also let a package depend on a range of versions, such as `^0.6.0`, instead of one
exact version. Such a package is a consumer of its dependency. `bolt make` then checks the
consumer against what the dependency promises. See [Range Dependencies](#range-dependencies)
and [The Range Dependency Check](#the-range-dependency-check).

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
- `overrides` lists the paths of dependencies that a consumer changes. See
  [Overrides](#overrides). It does not require `guarantees`.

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
- The package may not contain special files, such as FIFOs, sockets or device files.

### The Embedded Copy

`bolt make` adds the guarantees file to the package as `usr/share/bolt/guarantees.json`, with the
same lists in a fixed format. The next release reads the promises it must keep from there. The
`usr/share/bolt` directory is reserved for bolt. It is not covered by the guarantees and is left
out of every comparison. The content of the package may not contain anything under it. `bolt make`
fails if it does. If the content has `usr` or `usr/share`, each must be a directory, because
`bolt make` adds the file under them. Otherwise the build fails when it creates the package image.
If the content lacks `usr` or `usr/share`, `bolt make` adds the directory, owned by root with mode
0755. The checks also leave out `usr` and `usr/share` when nothing else is under them, because they
cannot tell them from the directories `bolt make` adds.

## Which Package Is Checked

Only development builds are compared with an earlier release. A build is a release build when
its `versionName` equals its `version`, which means it is built from a clean checkout of the
version tag (see [Release Builds](make.md#release-builds)). Any other build is a development
build.

- A release build is not compared. Check it as a development build before you tag it. Its
  guarantees file is still checked against the package and embedded in it.
- A development build is compared with its baseline: the release that the coming release will be
  compared with.

A build from the version tag is not compared, even when a dependency is a development build.
`bolt make` adds such a dependency to the `versionName`, so the package is not a release build.
But it differs from the release only by its dependencies, and it can never become a release:
`--release` rejects it, and it cannot serve as a baseline.

`bolt make` takes the baseline from the [local package store](local-package-store.md). It must be
there, and it must be a release build. Otherwise the build fails.

The store keeps one package for each version. A development build with the version of a release
replaces that release when it is installed with `--force-install`. `--install` refuses to replace
it.

### The Baseline

The baseline comes from the last release tag reachable in the repository. In this table the last
tag is `1.3.2`:

| Version in the package config | Baseline |
|-------------------------------|----------|
| `1.3.2`, the last release | `1.3.2` |
| `1.3.3`, the next patch | `1.3.2` |
| `1.4.0`, the next minor | `1.3.0`, the previous minor release |
| `2.0.0`, the next major | none: the release starts a new range |
| any other three numbers, such as `1.3.5` | an error: the version is not a valid successor |

With `"version": "auto"`, the version is the last tag, so the build is compared with the last
release. On a `release/<version>` branch, `"auto"` takes the version from the branch name instead
(see [Automatic Versioning](make.md#automatic-versioning)).

A minor release is checked against the previous minor release, not against the last patch
release. In a `0.x` package, the next minor starts a new range: after `0.6.2`, a `0.7.0` build
has no baseline.

A development build with the same version as the last release counts as a patch release, the
strictest reading. Without a release tag, or when the tag or the version is not three numbers,
nothing is compared.

`--baseline=<version>` names the baseline instead of the last tag. `bolt make` takes that release
from the local package store, as above. Release builds are still not compared. Use it when the
tags do not tell the baseline, for example when the versions do not have three numbers.

`--baseline-type=patch` or `--baseline-type=minor` says which [rules](#the-rules) apply: those of
a patch release or those of a minor release. Without it, a build is a patch release when its
version does not have three numbers, when its last number is not 0, or when it has the version of
its baseline. Otherwise it is a minor release.

## The Rules

Each path of the baseline is judged by its class in the baseline's embedded file. The new release
must keep the promise of that class, as described in [The Guarantees File](#the-guarantees-file).
A class in the new file is a promise for the releases that come after it. It does not apply to the
change from the baseline. Owner, extended attributes and modification times are not compared.

New paths depend on the release:

- A patch release (`Z > 0`) may add paths only under the `unstable` entries of its baseline. This
  is the room its minor release reserved.
- A minor release may add paths of any class, with new entries.

Packages are stacked into one rootfs, so a new file can change behavior without anyone asking
for it by name. That is why new paths come with minor releases. Keep `unstable` entries narrow,
such as one pattern per library for its versioned file, `usr/lib/libbase.so.0.*`, rather than
`usr/lib/lib*`. Their width is how much a patch release may add.

Within a range, the guarantees file changes only with minor releases:

- A patch release keeps the guarantees file of its baseline. It may not add, remove or move an
  entry. So all patch releases of `1.3` have the file of `1.3.0`, which is why `1.4.0` can be
  checked against `1.3.0`.
- A minor release may change the file, but a path of the baseline may never get a weaker class.
- A minor release may make a class stricter. The path may still change in that release, as its
  class in the baseline allows. The new promise holds from then on.

A baseline that embeds no guarantees file made no promises, so nothing is compared. A minor
release may change anything and add the first guarantees file. A patch release fails, because it
keeps the guarantees file of its baseline.

Only the rootfs is compared. The dependencies of the package are not checked.

### A New Range

A release that starts a new range (`X.0.0` with `X > 0`, or `0.Y.0`) has no baseline, so it may
change anything. This is also the only place where a producer may weaken its guarantees file.

A baseline that embeds a guarantees file this version of bolt cannot read is an error. This
usually means the baseline was built by a newer bolt: update bolt. Otherwise the next release has
to start a new range.

## Results

When a check fails, `bolt make` lists every problem, removes the package it built, and fails. Only
packages that pass are left behind. In case the change is intended, the error suggests the lowest
version that allows it. That is the next minor version when the change only breaks the rules for
patch releases. Otherwise it is the version that starts a new range. When the version does not
have three numbers, the error names only the kind of release. When `--baseline` or
`--baseline-type` would keep the next build from passing, the error also says how to change them.

A problem that repeats in a whole subtree is listed once, at the top of the subtree. When a
directory is listed because it was removed, added or replaced, the paths under it are not listed.

When no comparison runs, `bolt make` says why, for example
`Compatibility check skipped: 2.0.0 starts a new range after 1.3.2.`

## Range Dependencies

A dependency in the package config may name one exact version or a range:

| Value    | Accepted versions | Meaning |
|----------|-------------------|---------|
| `1.2.3`  | `1.2.3` | exact version |
| `^1.2.3` | `>=1.2.3 <2.0.0` | caret range: the leftmost non-zero component is fixed |
| `^0.3.1` | `>=0.3.1 <0.4.0` | |
| `^0.0.3` | `>=0.0.3 <0.0.4` | |
| `~1.2.3` | `>=1.2.3 <1.3.0` | tilde range: patch releases only |
| `~0.3.1` | `>=0.3.1 <0.4.0` | the same as `^0.3.1` |

The ranges follow [npm](https://docs.npmjs.com/cli/configuring-npm/package-json#dependencies).
Only `^` and `~` are supported. Other npm ranges make `bolt make` fail. When the versions of a
dependency do not have three numbers, its releases are checked only when they are built with
`--baseline` (see [The Baseline](#the-baseline)).

A tilde range keeps out minor releases, which may add new paths. It does not give more promises
than a caret range from the same version.

### Which Version Is Used

`bolt make` builds against the version that a range names, not the highest version in the
[local package store](local-package-store.md). For `^0.6.0`, it uses `0.6.0`. A range is a
promise to run with later versions, and the build is checked so that the promise holds.

Every package of the dependency graph that requires the same dependency must name the same
version. So `^0.6.0` and `0.6.0` work together, but `^0.6.0` and `^0.6.1` fail the build.

A dependency is chosen from a range when any package of the graph, the package being built
included, names it with a range.

### Requirements

- A dependency chosen from a range must embed a guarantees file. A release built without one can
  only be named by an exact version. `--no-range-dependency-check` does not lift this requirement.
- `--release` also requires every dependency to be a release version, as for exact versions.

## The Range Dependency Check

When a dependency is chosen from a range, `bolt make` checks the package against that
dependency. The check runs after the image is built and the [`bitbake.exclude`](make.md#exclude)
paths are removed from it, before the package is created.

The app image is compared with the dependency layers, merged in layer order. Each path of a
dependency layer has a provider, the topmost package that provides it. The rules apply only to
paths provided by a dependency chosen from a range. A dependency that every package names with an
exact version gets no rules.

Two rules apply:
- A path of a dependency layer that differs in the app image must be declared in `overrides`.
- A path that the app image adds may not be `unstable` in a dependency chosen from a range,
  unless it is declared in `overrides`.

A path of a dependency layer that is missing from the app image is not reported. A layer cannot
remove files, so the path stays on the device.

A path differs when its type, mode, symlink target, size or content differs. Owner, extended
attributes and modification times are not compared. An added directory is reported once, not with
everything under it.

A layer may hold a file without the directories above it. `bolt make` gives those directories
mode 0755, as an erofs image does, whatever the umask.

An added path is checked against the guarantees file that the dependency embeds. A patch release
may add paths under its `unstable` entries, so a later release could ship the same path. A minor
release may add paths anywhere, so a caret range still carries some of this risk.

### Overrides

A consumer declares the paths it changes, and the paths it adds under `unstable` entries of a
dependency, in the `compatibility` section of its `bolt.json` file:

```
  "compatibility": {
    "overrides": ["etc/myapp.conf"]
  }
```

Entries have the syntax of the [guarantees file](#entries).

When a later release of a dependency ships a path that the app image also has, the consumer's build
fails once its range names that release, if the two files differ. The consumer then declares the
path in `overrides`, or renames its file.

### Paths Bolt Handles Itself

- `etc/ld.so.cache` is a built-in override. The image build generates it for each image, so
  every app image has its own version. It needs no declaration.
- `usr/share/common-licenses` is outside the check. `bolt make` merges it on its own, and every
  package adds its licenses there.
- `usr/share/bolt`, where packages embed their guarantees file, is outside the check.
- `usr` and `usr/share` are never reported as added. A dependency chosen from a range always has
  them, because its guarantees file is under them.

### Results

When the check fails, `bolt make` lists every violation and fails before the package is created.

`--no-range-dependency-check` skips the range dependency check. The package does not record it.

## Limits

- [`bolt run`](run.md) does not support range dependencies yet. It looks for a package named by
  the exact value, so a package with a range dependency cannot be run yet.
- A [`direct`](make.md#direct) target does not resolve its dependencies, so the rules for ranges
  and the range dependency check do not apply to it.
