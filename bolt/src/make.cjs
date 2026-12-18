/*
 * If not stated otherwise in this file or this component's LICENSE file the
 * following copyright and licenses apply:
 *
 * Copyright 2025 RDK Management
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
*/

const { statSync, rmSync, readFileSync, mkdirSync, readdirSync, writeFileSync, realpathSync } = require('node:fs');
const { dirname, basename, isAbsolute } = require('node:path');
const { exec, execv, makeWorkDir, removeWorkDir, linkOrCopySync, getPathSegments } = require('./utils.cjs');
const { pack } = require('./pack.cjs');
const { commonOptions } = require('./commonOptions.cjs');
const { extract } = require('./extract.cjs');
const { Package } = require('./Package.cjs');
const { PackageStore } = require('./PackageStore.cjs');
const { PackageConfigStore } = require('./PackageConfigStore.cjs');
const { PackageBuilder } = require('./PackageBuilder.cjs');
const { PackageDependencyResolver } = require('./PackageDependencyResolver.cjs');
const { PackageConfig } = require('./PackageConfig.cjs');
const { PackageConfigBuilder } = require('./PackageConfigBuilder.cjs');
const { BackwardCompatibilityCheck } = require('./BackwardCompatibilityCheck.cjs');
const { RangeDependencyCheck } = require('./RangeDependencyCheck.cjs');

class PackageProvider {
  constructor(packageStore, configStore) {
    this.packageStore = packageStore;
    this.configStore = configStore;
  }

  getPackage(fullPackageName) {
    if (fullPackageName === this.configStore.getTopPackageFullName()) {
      return this.configStore.getTopConfig();
    }
    return this.packageStore?.getPackage(fullPackageName);
  }
}

function detectBitbakeEnvironment() {
  if (exec(`which bitbake >/dev/null; echo $?`).trim() !== "0" || !process.env.BUILDDIR) {
    throw new Error('Instructions to make package require bitbake environment.\n' +
      'Please source setup-environment script.');
  }
}

function detectMainLayerDir() {
  if (process.env.BUILDDIR) {
    const setupDonePath = process.env.BUILDDIR + "/conf/setup.done";
    if (statSync(setupDonePath, { throwIfNoEntry: false })?.isFile()) {
      const setupDone = readFileSync(setupDonePath, 'utf8').trim().split('\n');
      if (setupDone.length) {
        return setupDone.at(-1);
      }
    }
  }

  return null;
}

function validateFilePath(path) {
  if (statSync(path, { throwIfNoEntry: false })?.isFile()) {
    return path;
  }
  return null;
}

function writeSbomConf(workDir, mode) {
  const path = `${workDir}/sbom.conf`;
  const cond = mode === 'full'
    ? '1'
    : "${@'1' if 'GPL' in (d.getVar('LICENSE') or '') and not any(bb.data.inherits_class(c, d) for c in ('native','nativesdk','cross','crosssdk','cross-canadian')) else '0'}";

  writeFileSync(
    path,
    `INHERIT += "create-spdx"\n` +
    `SPDX_PRETTY = "1"\n` +
    `SPDX_INCLUDE_SOURCES = "${cond}"\n` +
    `SPDX_ARCHIVE_SOURCES = "${cond}"\n`
  );

  return path;
}

function bitbakeMakeOCIImage(image, options, workDir) {
  detectBitbakeEnvironment();
  const noSstate = options.noSstate ? ' --no-setscene' : '';
  const postread = options.sbom ? ` -R "${writeSbomConf(workDir, options.sbom)}"` : '';
  exec(`bitbake${noSstate}${postread} ${image}`, { stdio: 'inherit' });
  const defaultImage = `${process.env.BUILDDIR}/tmp-glibc/deploy/images/arm/${image}.tar`;
  const result = validateFilePath(defaultImage) ??
    validateFilePath(`${process.env.BUILDDIR}/tmp-glibc/deploy/images/arm64/${image}.tar`) ??
    validateFilePath(`${process.env.BUILDDIR}/tmp-glibc/deploy/images/amd64/${image}.tar`);

  if (result) {
    return result;
  }

  throw new Error(`Image not found: ${defaultImage}`);
}

async function make(packageAlias, options) {
  const workDir = makeWorkDir();
  try {
    await makeCommand(packageAlias, workDir, options);
  } finally {
    removeWorkDir(workDir);
  }
}

function resolvePackageConfigStore(target) {
  if (target.endsWith('.bolt.json')) {
    if (!statSync(target, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Bolt config file not found: ${target}`);
    }
    return new PackageConfigStore(dirname(target), basename(target, '.bolt.json'));
  }
  return new PackageConfigStore(detectMainLayerDir() ?? process.cwd(), target);
}

function validateExclude(exclude) {
  if (!Array.isArray(exclude)) {
    throw new Error(`bitbake.exclude must be an array of rootfs-relative paths`);
  }
  for (const path of exclude) {
    const segments = typeof path === 'string' ? getPathSegments(path) : [];
    if (segments.length === 0 || segments.includes('..') || isAbsolute(path)) {
      throw new Error(`Invalid bitbake.exclude entry: ${JSON.stringify(path)} (must be a relative path inside the rootfs)`);
    }
  }
}

async function makeCommand(packageAlias, workDir, options) {
  const packageConfigStore = resolvePackageConfigStore(packageAlias);
  const packageConfig = packageConfigStore.getTopConfig();
  const packageBoltConfig = packageConfigStore.getTopBoltConfig();

  const packageConfigBuilder = new PackageConfigBuilder(packageConfig);
  packageConfigBuilder.resolveAutoValues(packageConfigStore.getPath());
  packageConfigBuilder.updateVersionNameIfNotSpecified(packageConfigStore.getPath());
  const guarantees = packageBoltConfig.getGuarantees();
  const overrides = packageBoltConfig.getOverrides();
  if (options.baseline && !guarantees) {
    throw new Error('--baseline requires a guarantees file, named in the compatibility section of the .bolt.json file');
  }
  const baseline = guarantees ? packageConfigBuilder.findBaseline(packageConfigStore.getPath(), options.baseline) : {};

  const searchedStoreDirs = [];
  const packageStore = PackageStore.find(workDir, searchedStoreDirs);

  if ((options.install || baseline.version) && !packageStore) {
    const purpose = baseline.version
      ? ` It must hold the baseline ${PackageConfig.makeFullName(packageConfig.getId(), baseline.version)}.`
      : '';
    throw new Error(`Could not find the local package store.${purpose} Searched in:\n${searchedStoreDirs.join('\n')}`);
  }

  const baselinePkg = baseline.version
    ? packageStore.getBaselinePackage(packageConfig.getId(), baseline.version, options.packageStoreURL)
    : null;
  if (baselinePkg && realpathSync('.') === realpathSync(packageStore.getPath()) &&
      basename(baselinePkg.getPath()) === Package.makeFileName(packageConfig.getFullName())) {
    throw new Error(`The new package would replace the baseline ${baselinePkg.getPath()}. ` +
      'Run bolt make outside the local package store.');
  }

  let contentFile;
  let imageTarPath;

  if (options.sbom && !packageBoltConfig.getBitbakeImage()) {
    throw new Error(`--sbom is only supported for bitbake targets`);
  }

  if (options.noSstate && !packageBoltConfig.getBitbakeImage()) {
    throw new Error(`--no-sstate is only supported for bitbake targets`);
  }

  if (options.release) {
    const updatedPackageConfig = packageConfigBuilder.create();
    if (!updatedPackageConfig.isReleaseVersion()) {
      throw new Error(`Repository ${packageConfigStore.getPath()} is not in a release state: ` +
        `package version is ${updatedPackageConfig.getVersion()} but version name is ${updatedPackageConfig.getVersionName()}`);
    }
  }

  if (packageBoltConfig.getBitbakeImage()) {
    const packageRootfsDir = `${workDir}/${packageConfig.getFullName()}-rootfs`;
    const packageLayerArchive = `${workDir}/${packageConfig.getFullName()}-layer.tgz`;
    const exclude = packageBoltConfig.getBitbakeExclude();
    validateExclude(exclude);
    const dependencies = PackageDependencyResolver.getDependencies(
      packageConfig.getFullName(),
      new PackageProvider(packageStore, packageConfigStore)
    );
    const packages = dependencies.getPackages();

    dependencies.assertRangeDependenciesHaveGuarantees();

    if (options.release) {
      for (const pkg of packages) {
        if (!pkg.isReleaseVersion()) {
          throw new Error(`Non-release dependency detected: ${pkg.getFullName()} (version name: ${pkg.getVersionName()})`);
        }
      }
    }

    contentFile = packageRootfsDir + ".tgz";
    imageTarPath = bitbakeMakeOCIImage(packageBoltConfig.getBitbakeImage(), options, workDir);
    const platform = PackageConfig.makePlatformConfigFromOCIImageConfig(
      extract(imageTarPath, contentFile, { returnConfig: true })
    );
    packageConfigBuilder.setPlatform(platform);

    if (packages.length || exclude.length) {
      const packageRootfsArchive = contentFile;
      mkdirSync(packageRootfsDir, { recursive: true });
      execv('tar', ['xpf', packageRootfsArchive, '-C', packageRootfsDir]);
      PackageBuilder.removeExcluded(packageRootfsDir, exclude);

      if (dependencies.hasRangeDependencies() && !options.noRangeDependencyCheck) {
        new RangeDependencyCheck(dependencies, overrides).run(packageRootfsDir);
      }

      const packageBuilder = new PackageBuilder(`${workDir}/${packageConfig.getFullName()}`);

      for (const pkg of packages) {
        if (!pkg.isCompatible(platform)) {
          throw new Error(`Package ${pkg.getFullName()} is prepared for platform incompatible with ${JSON.stringify(platform)}`);
        }
        if (!pkg.isReleaseVersion()) {
          packageConfigBuilder.updateVersionNameWithCustomDependency(pkg);
        }
        packageBuilder.merge(pkg.getLayerDir());
      }

      packageBuilder.merge(packageRootfsDir, ['usr/share/common-licenses']);
      packageBuilder.finish(packageLayerArchive);
      contentFile = packageLayerArchive;
    }
  } else if (packageBoltConfig.getDirectArchive()) {
    if (packageBoltConfig.getDirectScript()) {
      const scriptPath = packageConfigStore.resolveRelativePath(packageBoltConfig.getDirectScript());
      execv(scriptPath, [], { cwd: dirname(scriptPath), stdio: 'inherit' });
    }
    contentFile = packageConfigStore.resolveRelativePath(packageBoltConfig.getDirectArchive());
    if (!statSync(contentFile, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Archive not found: ${contentFile}`);
    }
  } else if (packageBoltConfig.isDirectEmpty()) {
    contentFile = workDir + '/empty.tgz';
    exec(`tar czf ${contentFile} --files-from /dev/null`);
  }

  if (contentFile) {
    const packageConfigPath = `${workDir}/${packageConfig.getFullName()}.json`;
    packageConfigBuilder.store(packageConfigPath);

    if (guarantees) {
      contentFile = PackageBuilder.appendGuarantees(contentFile, guarantees, workDir);
    }

    if (options.sbom) {
      const imageName = packageBoltConfig.getBitbakeImage();
      const imageDir = dirname(imageTarPath);
      const machine = basename(imageDir);
      const deployDir = dirname(dirname(imageDir));
      const sbomFile = `${imageName}-${machine}.spdx.tar.zst`;
      const sbomLink = `${imageDir}/${sbomFile}`;
      const licenseManifest = `${deployDir}/licenses/${imageName}-${machine}/license.manifest`;

      if (!statSync(sbomLink, { throwIfNoEntry: false })) {
        throw new Error(`SBOM file not found: ${sbomLink}`);
      }
      if (!statSync(licenseManifest, { throwIfNoEntry: false })) {
        throw new Error(`License manifest not found: ${licenseManifest}`);
      }

      const sbomBase = `${process.cwd()}/sbom/${machine}/${packageConfig.getFullName()}`;
      const sbomExtractDir = `${sbomBase}/sbom`;

      rmSync(sbomBase, { recursive: true, force: true });
      mkdirSync(sbomExtractDir, { recursive: true });
      exec(`tar --zstd -xf "${sbomLink}" -C "${sbomExtractDir}"`);
      linkOrCopySync(licenseManifest, `${sbomBase}/license.manifest`, true);

      const recipesDir = `${deployDir}/spdx/${machine}/recipes`;

      if (options.sbom === 'optimized') {
        const { makeOptimizedSbom } = require('./make-sbom-optimized.cjs');
        makeOptimizedSbom({
          sbomBase,
          recipesDir,
          imageName,
          machine,
        });
      } else {
        const recipeSources = statSync(recipesDir, { throwIfNoEntry: false })?.isDirectory()
          ? readdirSync(recipesDir).filter(name => name.startsWith('recipe-') && name.endsWith('.tar.zst'))
          : [];
        for (const name of recipeSources) {
          linkOrCopySync(`${recipesDir}/${name}`, `${sbomExtractDir}/${name}`, true);
        }
        console.log(`Wrote SBOM to ${sbomExtractDir} (${recipeSources.length} recipe source archives)`);
      }
    }

    pack(packageConfigPath, contentFile, options);

    const packageFileName = Package.makeFileName(packageConfig.getFullName());

    if (guarantees) {
      try {
        const builtPkg = Package.open(packageFileName, `${workDir}/built`);
        builtPkg.validateGuarantees();
        console.log(`Guarantees check passed: the guarantees file fits ${builtPkg.getDisplayName()}.`);
        if (baselinePkg) {
          new BackwardCompatibilityCheck(baselinePkg, builtPkg, {
            releaseType: options.baselineType,
            baselineGiven: Boolean(options.baseline),
          }).run();
        } else {
          console.log(`Compatibility check skipped: ${baseline.reason}.`);
        }
      } catch (e) {
        rmSync(packageFileName, { force: true });
        console.log(`Removed ${packageFileName}`);
        throw e;
      }
    }

    if (options.install) {
      try {
        linkOrCopySync(packageFileName, packageStore.getPath() + '/' + packageFileName, options.overwrite);
      } catch (err) {
        if (err.code === 'EEXIST') {
          throw new Error(`File ${packageStore.getPath() + '/' + packageFileName} already exists, use --force-install to overwrite.`);
        } else {
          throw err;
        }
      }
      console.log(`Installed ${packageFileName} in ${packageStore.getPath()}`);
    }
  } else {
    throw new Error(`No instructions to make ${packageAlias}!`);
  }
}

exports.make = make;

exports.makeOptions = {
  key: commonOptions.key,
  cert: commonOptions.cert,
  packageStoreURL: commonOptions.packageStoreURL,

  install(params, result) {
    if (params.options.install === "") {
      Object.assign(result, {
        install: true,
      });
      return true;
    }
    return false;
  },

  sbom(params, result) {
    const v = params.options.sbom;
    if (v === '') {
      result.sbom = 'full';
      return true;
    }
    if (v === 'full' || v === 'with-gpl-sources' || v === 'optimized') {
      result.sbom = v;
      return true;
    }
    return false;
  },

  "no-sstate"(params, result) {
    return (result.noSstate = (params.options["no-sstate"] === ''));
  },

  release(params, result) {
    return (result.release = (params.options.release === ''));
  },

  baseline(params, result) {
    result.baseline = params.options.baseline;
    return Boolean(result.baseline) && !result.baseline.includes('/');
  },

  "baseline-type"(params, result) {
    if (params.options.baseline === undefined) {
      console.error('Error: --baseline-type requires --baseline');
      return false;
    }
    result.baselineType = params.options["baseline-type"];
    return result.baselineType === 'patch' || result.baselineType === 'minor';
  },

  "no-range-dependency-check"(params, result) {
    return (result.noRangeDependencyCheck = (params.options["no-range-dependency-check"] === ''));
  },

  "force-install"(params, result) {
    if (params.options["force-install"] === "") {
      Object.assign(result, {
        install: true,
        overwrite: true,
      });
      return true;
    }
    return false;
  }
};
