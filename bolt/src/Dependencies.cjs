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
const { throwIfAny } = require('./utils.cjs');
const { FileTree } = require('./FileTree.cjs');

class Dependencies {
  constructor(packages, rangeDependencyIds) {
    this.packages = packages;
    this.rangeDependencyIds = rangeDependencyIds;
  }

  getPackages() {
    return this.packages;
  }

  isRangeDependency(pkg) {
    return this.rangeDependencyIds.has(pkg.getId());
  }

  getRangeDependencies() {
    return this.packages.filter(pkg => this.isRangeDependency(pkg));
  }

  hasRangeDependencies() {
    return this.getRangeDependencies().length > 0;
  }

  assertRangeDependenciesHaveGuarantees() {
    const missing = this.getRangeDependencies().filter(pkg => !pkg.hasGuarantees());
    throwIfAny(missing.map(pkg => pkg.getFullName()),
      `A dependency chosen from a range must embed a guarantees file at ${config.PACKAGE_GUARANTEES_PATH}`,
      'package');
  }

  getMergedTree() {
    this.mergeLayers();
    return this.mergedTree;
  }

  getProvider(path) {
    this.mergeLayers();
    return this.providers.get(path);
  }

  mergeLayers() {
    if (this.mergedTree) {
      return;
    }
    this.mergedTree = new FileTree();
    this.providers = new Map();
    for (const provider of this.packages) {
      const tree = this.getTreeOf(provider);
      for (const path of tree.getPaths()) {
        this.mergedTree.add(path, tree.get(path));
        this.providers.set(path, provider);
      }
    }
  }

  getTreeOf(pkg) {
    if (this.isRangeDependency(pkg)) {
      return pkg.getTree();
    }
    const contentDir = pkg.getContentDir();
    if (!contentDir) {
      return new FileTree();
    }
    return FileTree.read(contentDir, { allowSpecialFiles: true });
  }
}

exports.Dependencies = Dependencies;
