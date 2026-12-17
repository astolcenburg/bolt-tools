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

const { statSync, readFileSync } = require('node:fs');
const { dirname } = require('node:path');
const { PathEntry } = require('./PathEntry.cjs');
const { FileTree } = require('./FileTree.cjs');

const CLASSES = ['stable', 'mutable', 'unstable'];
const STRICTNESS = { stable: 2, mutable: 1, unstable: 0 };

class Guarantees {
  static getStricter(a, b) {
    return STRICTNESS[a] >= STRICTNESS[b] ? a : b;
  }

  static isWeaker(cls, than) {
    return STRICTNESS[cls] < STRICTNESS[than];
  }

  static fromFile(path) {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
      return null;
    }
    let data;
    try {
      data = JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
      throw new Error(`${path}: ${e.message}`);
    }
    return Guarantees.parse(data, path);
  }

  static parse(data, source) {
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new Error(`${source} must contain an object`);
    }
    for (const key in data) {
      if (!CLASSES.includes(key)) {
        throw new Error(`${source}: unknown setting "${key}" (expected ${CLASSES.join(', ')})`);
      }
    }
    const lists = {};
    const listed = new Map();
    for (const cls of CLASSES) {
      const list = data[cls] === undefined ? [] : data[cls];
      if (!Array.isArray(list)) {
        throw new Error(`${source}: "${cls}" must be an array of paths`);
      }
      for (const text of list) {
        if (typeof text === 'string' && listed.has(text)) {
          const first = listed.get(text);
          const where = first === cls ? `in "${cls}"` : `("${first}" and "${cls}")`;
          throw new Error(`${source}: "${text}" is listed twice ${where}`);
        }
        listed.set(text, cls);
      }
      lists[cls] = [...list];
    }
    return new Guarantees(lists, source);
  }

  constructor(lists, source) {
    this.lists = lists;
    this.entries = CLASSES.flatMap(cls =>
      lists[cls].map(text => ({ cls, entry: new PathEntry(text, `${source}: "${cls}"`) })));
  }

  getClassOf(path) {
    return this.classify(path).cls;
  }

  getEntryChanges(other) {
    return CLASSES.flatMap(cls => [
      ...other.lists[cls].filter(text => !this.lists[cls].includes(text)).map(text => `${cls} entry "${text}" added`),
      ...this.lists[cls].filter(text => !other.lists[cls].includes(text)).map(text => `${cls} entry "${text}" removed`),
    ]);
  }

  classify(path) {
    const matched = this.entries.filter(({ entry }) => entry.matches(path));
    if (!matched.length) {
      return { cls: 'stable', matched, tie: null };
    }
    const depth = Math.max(...matched.map(({ entry }) => entry.depth));
    const deepest = matched.filter(({ entry }) => entry.depth === depth);
    const exact = deepest.find(({ entry }) => !entry.pattern);
    if (exact) {
      return { cls: exact.cls, matched, tie: null };
    }
    const cls = deepest.map(({ cls }) => cls).reduce(Guarantees.getStricter);
    const other = deepest.find(({ cls }) => cls !== deepest[0].cls);
    return { cls, matched, tie: other ? [deepest[0], other] : null };
  }

  getProblemsWith(tree) {
    const problems = [];
    const used = new Set();
    const ties = new Map();
    for (const path of tree.getPaths()) {
      const pathText = FileTree.getText(path);
      const { matched, tie } = this.classify(pathText);
      matched.forEach(listed => used.add(listed));
      if (tie) {
        const [a, b] = tie;
        const text = `matched at the same depth by "${a.entry.text}" (${a.cls}) and "${b.entry.text}" (${b.cls})`;
        ties.set(path, text);
        if (ties.get(dirname(path)) !== text) {
          problems.push(`${pathText}: ${text}`);
        }
      }
    }
    for (const listed of this.entries) {
      if (listed.cls !== 'unstable' && !used.has(listed)) {
        problems.push(`${listed.entry.text}: ${listed.cls} entry matches no path`);
      }
    }
    return problems;
  }

  toText() {
    return JSON.stringify(this.lists, null, 2) + '\n';
  }
}

exports.Guarantees = Guarantees;
