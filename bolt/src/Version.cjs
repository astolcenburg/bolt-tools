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

const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

class Version {
  static parse(text) {
    if (typeof text !== 'string' || !VERSION_RE.test(text)) {
      return null;
    }
    return new Version(...text.split('.').map(Number));
  }

  constructor(major, minor, patch) {
    this.major = major;
    this.minor = minor;
    this.patch = patch;
  }

  toString() {
    return `${this.major}.${this.minor}.${this.patch}`;
  }

  getNextPatchVersion() {
    return new Version(this.major, this.minor, this.patch + 1);
  }

  getNextMinorVersion() {
    return new Version(this.major, this.minor + 1, 0);
  }

  getNextMajorVersion() {
    return new Version(this.major + 1, 0, 0);
  }

  getNextBreakingVersion() {
    return this.major === 0 ? this.getNextMinorVersion() : this.getNextMajorVersion();
  }

  getBaselineVersionFor(version) {
    const nextPatch = this.getNextPatchVersion().toString();
    const nextMinor = this.getNextMinorVersion().toString();
    const nextMajor = this.getNextMajorVersion().toString();

    if (version === this.toString() || version === nextPatch) {
      return this;
    }
    if (version === nextMinor && this.major > 0) {
      return new Version(this.major, this.minor, 0);
    }
    if (version === nextMinor || version === nextMajor) {
      return null;
    }
    throw new Error(
      `Version ${version} is not a valid successor of the last release ${this} ` +
      `(expected ${this}, ${nextPatch}, ${nextMinor} or ${nextMajor})`
    );
  }
}

exports.Version = Version;
