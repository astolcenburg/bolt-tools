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

const { PackageConfig } = require('./PackageConfig.cjs');
const { Dependencies } = require('./Dependencies.cjs');
const { Version } = require('./Version.cjs');

const UNSUPPORTED_VERSION_RE = /^$|[\s<>=|*/]/;

function isRange(requirement) {
  return /^[\^~]/.test(requirement);
}

function getVersionNamedBy(requirement) {
  return isRange(requirement) ? requirement.slice(1) : requirement;
}

function validateId(pkg, id) {
  if (id === '' || id.includes('/')) {
    throw new Error(`${pkg.getFullName()}: dependency ${JSON.stringify(id)} has an invalid id. ` +
      'The id becomes part of a file name, so it may not be empty or contain "/".');
  }
}

function validateRequirement(pkg, id, requirement) {
  const prefix = `${pkg.getFullName()}: dependency ${JSON.stringify(id)} ` +
    `has the version ${JSON.stringify(requirement)}`;
  if (typeof requirement !== 'string' || UNSUPPORTED_VERSION_RE.test(requirement)) {
    throw new Error(`${prefix}, which bolt does not support. ` +
      'Use an exact version such as 1.2.3, or a range such as ^1.2.3 or ~1.2.3.');
  }
  if (isRange(requirement) && !Version.parse(getVersionNamedBy(requirement))) {
    throw new Error(`${prefix}, which is a range that does not name a version of three numbers. ` +
      'Use a range such as ^1.2.3 or ~1.2.3.');
  }
}

class PackageDependencyResolver {
  static getDependencies(basePackageFullName, packageProvider) {
    const packages = [];
    const pkgs = new Map();
    const rangeDependencyIds = new Set();

    function gatherPackages(fullName) {
      const pkg = packageProvider.getPackage(fullName);

      if (!pkg) {
        throw new Error(`Required ${fullName}.bolt package not found!\n` +
          'Please deliver it in the "bolts" directory.'
        );
      }
      if (fullName === pkg.getFullName()) {
        const foundPkgVersion = pkgs.get(pkg.getId());

        if (foundPkgVersion === undefined) {
          pkgs.set(pkg.getId(), pkg.getVersion());

          const dependencies = pkg.getDependencies();

          for (const dependency in dependencies) {
            const requirement = dependencies[dependency];
            validateId(pkg, dependency);
            validateRequirement(pkg, dependency, requirement);
            if (isRange(requirement)) {
              rangeDependencyIds.add(dependency);
            }
            gatherPackages(PackageConfig.makeFullName(dependency, getVersionNamedBy(requirement)));
          }

          packages.push(pkg);
        } else if (foundPkgVersion === pkg.getVersion()) {
          console.warn(`Multiple packages depend on the same package ${pkg.getVersion()} ${foundPkgVersion}!`);
        } else {
          throw new Error(`Multiple packages depend on different versions of the same package ${pkg.getId()} ${foundPkgVersion} vs ${pkg.getVersion()}!`);
        }
      } else {
        throw new Error(`Package name does not match package config ${fullName} vs ${pkg.getFullName()}`);
      }
    }

    gatherPackages(basePackageFullName);

    return new Dependencies(packages.slice(0, -1), rangeDependencyIds);
  }
}

exports.PackageDependencyResolver = PackageDependencyResolver;
