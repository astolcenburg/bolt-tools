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

class PathEntry {
  constructor(text, source) {
    if (typeof text !== 'string' || text === '') {
      throw new Error(`${source} must be an array of paths`);
    }
    const parts = text.split('/');
    if (parts.some(part => part === '' || part === '.' || part === '..')) {
      throw new Error(`${source} entry "${text}" must be a relative path without a leading or ` +
        `trailing "/" and without empty, "." or ".." components`);
    }
    const last = parts.at(-1);
    const stars = text.split('*').length - 1;
    if (stars > 1) {
      throw new Error(`${source} entry "${text}" may have only one "*"`);
    }
    if (stars === 1 && !last.includes('*')) {
      throw new Error(`${source} entry "${text}" may have a "*" only in its last name component`);
    }

    this.text = text;
    this.depth = parts.length;
    this.parent = parts.slice(0, -1).join('/');
    const [prefix, suffix] = last.split('*');
    this.pattern = stars ? { prefix, suffix } : null;
  }

  matches(path) {
    if (!this.pattern) {
      return path === this.text || path.startsWith(this.text + '/');
    }
    const parts = path.split('/');
    return parts.length >= this.depth &&
      parts.slice(0, this.depth - 1).join('/') === this.parent &&
      this.matchesName(parts[this.depth - 1]);
  }

  matchesName(name) {
    const { prefix, suffix } = this.pattern;
    return name.length >= prefix.length + suffix.length && name.startsWith(prefix) && name.endsWith(suffix);
  }
}

exports.PathEntry = PathEntry;
