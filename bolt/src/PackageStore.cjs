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

const { statSync } = require('node:fs');
const { resolve } = require('path');
const { Package } = require('./Package.cjs');
const { PackageConfig } = require('./PackageConfig.cjs');

const PACKAGE_STORE_DIR = 'bolts';
const MAX_DEPTH = 100;

class PackageStore {
  static find(workDir, searched) {
    let base = process.env.BUILDDIR ?? process.cwd();
    let foundPath;

    for (let i = 0; i < MAX_DEPTH; ++i) {
      const path = resolve(base + '/' + PACKAGE_STORE_DIR);
      searched?.push(path);

      if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
        foundPath = path;
        break;
      } else if (path !== '/' + PACKAGE_STORE_DIR) {
        base += '/..';
      } else {
        break;
      }
    }

    if (foundPath) {
      return new PackageStore(foundPath, workDir);
    }

    return null;
  }

  constructor(path, workDir) {
    this.path = path;
    this.workDir = workDir;
  }

  generatePackagePath(packageFullName) {
    return `${this.path}/${Package.makeFileName(packageFullName)}`;
  }

  getPackage(packageFullName) {
    return Package.fromPathAndFullName(this.generatePackagePath(packageFullName), packageFullName, this.workDir);
  }

  getPath() {
    return this.path;
  }

  getBaselinePackage(id, version, packageStoreURL) {
    const fullName = PackageConfig.makeFullName(id, version);
    const pkg = this.getPackage(fullName);
    if (!pkg) {
      throw new Error(
        `Baseline package ${fullName} not found in ${this.path}.` +
        (packageStoreURL ? ` Fetch it with "bolt fetch ${fullName}".` : '')
      );
    }
    const replaceHint = packageStoreURL ? ` Get the release with "bolt fetch ${fullName} --force".` : '';
    if (pkg.getFullName() !== fullName) {
      throw new Error(
        `Baseline package file ${fullName}.bolt in ${this.path} contains ${pkg.getFullName()}.${replaceHint}`
      );
    }
    if (!pkg.isReleaseVersion()) {
      throw new Error(
        `Baseline package ${fullName} is not a release build (version name ${pkg.getVersionName()}).${replaceHint}`
      );
    }
    return pkg;
  }
}

exports.PackageStore = PackageStore;
