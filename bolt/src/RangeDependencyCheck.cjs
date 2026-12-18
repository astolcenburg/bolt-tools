/*
 * If not stated otherwise in this file or this component's LICENSE file the
 * following copyright and licenses apply:
 *
 * Copyright 2026 RDK Management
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

const config = require('./config.cjs');
const { isUnder, throwIfAny } = require('./utils.cjs');
const { FileTree } = require('./FileTree.cjs');

const BUILTIN_OVERRIDES = ['etc/ld.so.cache'];
const UNCHECKED_DIRECTORIES = ['usr/share/common-licenses'];

class RangeDependencyCheck {
  constructor(dependencies, overrides) {
    this.dependencies = dependencies;
    this.overrides = overrides;
  }

  run(appRootfs) {
    console.log('Checking the package against the dependencies chosen from a range...');
    const appTree = FileTree.read(appRootfs, { allowSpecialFiles: true });
    throwIfAny(this.getViolations(appTree), 'Range dependency check failed', 'violation',
      'Declare intended changes in "compatibility.overrides" of the bolt config, rename the new paths, ' +
      'or remove them from the image with "bitbake.exclude".');
    console.log('Range dependency check passed.');
  }

  getViolations(appTree) {
    const dependencyTree = this.dependencies.getMergedTree();
    return [
      ...this.getChangedViolations(appTree, dependencyTree),
      ...this.getAddedViolations(appTree, dependencyTree),
    ];
  }

  getChangedViolations(appTree, dependencyTree) {
    const violations = [];

    for (const path of dependencyTree.getPaths()) {
      const pathText = FileTree.getText(path);
      const dependencyNode = dependencyTree.get(path);
      const appNode = appTree.get(path);
      const provider = this.dependencies.getProvider(path);
      if (!appNode || !this.dependencies.isRangeDependency(provider) || this.isUnchecked(pathText)) {
        continue;
      }
      const change = dependencyNode.describeChange(appNode);
      if (change && !this.isOverride(pathText)) {
        violations.push(`${pathText}: ${change} compared with ${provider.getFullName()}, ` +
          'and not declared in overrides');
      }
    }
    return violations;
  }

  getAddedViolations(appTree, dependencyTree) {
    const violations = [];
    const reportedPaths = [];
    const rangeDependencies = this.dependencies.getRangeDependencies();

    for (const path of appTree.getPaths()) {
      const pathText = FileTree.getText(path);
      if (dependencyTree.get(path) || this.containsBoltDirectory(path) || this.isUnchecked(pathText) ||
          this.isOverride(pathText) || reportedPaths.some(directory => isUnder(path, directory))) {
        continue;
      }
      const reservedBy = rangeDependencies.find(pkg => pkg.getGuarantees().getClassOf(pathText) === 'unstable');
      if (reservedBy) {
        violations.push(`${pathText}: added by the app image under an unstable entry of ${reservedBy.getFullName()}, ` +
          'which a later release may ship, and not declared in overrides');
        reportedPaths.push(path);
      }
    }
    return violations;
  }

  containsBoltDirectory(path) {
    return isUnder(config.PACKAGE_BOLT_DIRECTORY, path);
  }

  isUnchecked(path) {
    return UNCHECKED_DIRECTORIES.some(directory => isUnder(path, directory));
  }

  isOverride(path) {
    return BUILTIN_OVERRIDES.includes(path) || this.overrides.some(entry => entry.matches(path));
  }
}

exports.RangeDependencyCheck = RangeDependencyCheck;
