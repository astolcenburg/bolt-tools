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

const { resolve, isAbsolute, dirname } = require('node:path');
const { Guarantees } = require('./Guarantees.cjs');
const { PathEntry } = require('./PathEntry.cjs');

const COMPATIBILITY_KEYS = ['guarantees', 'overrides'];

class BoltConfig {
  static validateCompatibility(compatibility) {
    if (typeof compatibility !== 'object' || compatibility === null || Array.isArray(compatibility)) {
      throw new Error('The "compatibility" section of the bolt config must be an object');
    }
    for (const key in compatibility) {
      if (!COMPATIBILITY_KEYS.includes(key)) {
        throw new Error(`Unknown "compatibility" setting "${key}" (expected ${COMPATIBILITY_KEYS.join(', ')})`);
      }
    }
    const { guarantees } = compatibility;
    if (guarantees !== undefined && (typeof guarantees !== 'string' || isAbsolute(guarantees))) {
      throw new Error('"compatibility.guarantees" must be the path of the guarantees file, ' +
        `relative to the bolt.json file: ${JSON.stringify(guarantees)}`);
    }
    if (compatibility.overrides !== undefined && !Array.isArray(compatibility.overrides)) {
      throw new Error('"compatibility.overrides" must be an array of paths');
    }
    return compatibility;
  }

  constructor(data, path) {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new Error(`Bolt config ${path} must contain an object`);
    }
    this.data = data;
    this.path = path;
  }

  getPackageConfigPath() {
    return this.data.config;
  }

  getBitbakeImage() {
    return this.data.bitbake?.image;
  }

  getBitbakeExclude() {
    return this.data.bitbake?.exclude ?? [];
  }

  getDirectArchive() {
    return this.data.direct?.archive;
  }

  getDirectScript() {
    return this.data.direct?.script;
  }

  isDirectEmpty() {
    return Boolean(this.data.direct?.empty);
  }

  resolvePath(relativePath) {
    return resolve(dirname(this.path), relativePath);
  }

  getCompatibility() {
    return BoltConfig.validateCompatibility(this.data.compatibility ?? {});
  }

  getGuarantees() {
    const guaranteesFile = this.getCompatibility().guarantees;
    if (guaranteesFile === undefined) {
      return null;
    }
    const path = this.resolvePath(guaranteesFile);
    const guarantees = Guarantees.fromFile(path);
    if (!guarantees) {
      throw new Error(`Compatibility guarantees file not found, or not a file: ${path} ("compatibility.guarantees")`);
    }
    return guarantees;
  }

  getOverrides() {
    return (this.getCompatibility().overrides ?? [])
      .map(text => new PathEntry(text, 'The "compatibility" section of the bolt config: "overrides"'));
  }
}

exports.BoltConfig = BoltConfig;
