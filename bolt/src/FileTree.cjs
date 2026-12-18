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

const { readdirSync, lstatSync, chmodSync, readlinkSync } = require('node:fs');
const { dirname } = require('node:path');
const config = require('./config.cjs');
const { isUnder } = require('./utils.cjs');
const { hashFile } = require('./tools/sha256.cjs');

const MODE_MASK = 0o7777;
const OWNER_READ = 0o400;
const OWNER_SEARCH = 0o100;
const READ_AND_SEARCH = OWNER_READ | OWNER_SEARCH;

function getPathText(bytes) {
  const text = bytes.toString();
  if (Buffer.from(text).equals(bytes)) {
    return text;
  }
  return [...bytes].map(byte => (byte < 0x80 ? String.fromCharCode(byte) : `\\x${byte.toString(16)}`)).join('');
}

class FileNode {
  static fromDisk(absolutePath, path, allowSpecialFiles) {
    const stat = lstatSync(absolutePath);
    const mode = stat.mode & MODE_MASK;
    if (stat.isSymbolicLink()) {
      const target = readlinkSync(absolutePath, { encoding: 'buffer' });
      return new FileNode('symlink', mode, { target });
    }
    if (stat.isDirectory()) {
      return new FileNode('directory', mode);
    }
    if (stat.isFile()) {
      return new FileNode('file', mode, { size: stat.size, absolutePath });
    }
    if (allowSpecialFiles) {
      return new FileNode('special', mode);
    }
    throw new Error(`Special files are not supported: ${FileTree.getText(path)}`);
  }

  constructor(type, mode, { target, size, absolutePath } = {}) {
    this.type = type;
    this.mode = mode;
    this.target = target;
    this.size = size;
    this.absolutePath = absolutePath;
    this.digest = null;
  }

  isDirectory() {
    return this.type === 'directory';
  }

  getHash() {
    this.digest ??= hashFile(this.absolutePath);
    return this.digest;
  }

  readHash() {
    const unreadable = (this.mode & OWNER_READ) === 0;
    if (unreadable) {
      chmodSync(this.absolutePath, this.mode | OWNER_READ);
    }
    try {
      return this.getHash();
    } finally {
      if (unreadable) {
        chmodSync(this.absolutePath, this.mode);
      }
    }
  }

  describeChange(other) {
    if (this.type !== other.type) {
      return `${this.type} became ${other.type}`;
    }
    if (this.mode !== other.mode) {
      return `mode ${this.mode.toString(8)} became ${other.mode.toString(8)}`;
    }
    if (this.type === 'symlink' && !this.target.equals(other.target)) {
      return `symlink target ${getPathText(this.target)} became ${getPathText(other.target)}`;
    }
    if (this.type === 'file' && this.size !== other.size) {
      return `size ${this.size} became ${other.size}`;
    }
    if (this.type === 'file' && this.getHash() !== other.getHash()) {
      return 'content changed';
    }
    return null;
  }
}

class FileTree {
  static getText(path) {
    return path.split('/').map(name => getPathText(Buffer.from(name, 'latin1'))).join('/');
  }

  static read(rootDir, options = {}) {
    const tree = new FileTree(options);
    tree.readDirectory(Buffer.from(rootDir), '');
    tree.removeBoltDirectory();
    return tree;
  }

  constructor({ allowSpecialFiles = false } = {}) {
    this.nodes = new Map();
    this.allowSpecialFiles = allowSpecialFiles;
  }

  readDirectory(directory, relative, reachable = true) {
    const mode = lstatSync(directory).mode & MODE_MASK;
    const locked = (mode & READ_AND_SEARCH) !== READ_AND_SEARCH;
    const reachableInside = reachable && (mode & OWNER_SEARCH) !== 0;
    if (locked) {
      chmodSync(directory, mode | READ_AND_SEARCH);
    }
    try {
      const names = new Set();
      for (const name of readdirSync(directory, { encoding: 'buffer' })) {
        const absolutePath = Buffer.concat([directory, Buffer.from('/'), name]);
        const path = relative ? `${relative}/${name.toString('latin1')}` : name.toString('latin1');
        const text = getPathText(name);
        if (names.has(text)) {
          throw new Error(`Two file names read as the same path: ${FileTree.getText(path)}`);
        }
        names.add(text);
        const node = FileNode.fromDisk(absolutePath, path, this.allowSpecialFiles);
        if (node.type === 'file' && !(reachableInside && (node.mode & OWNER_READ))) {
          node.readHash();
        }
        this.add(path, node);
        if (node.isDirectory()) {
          this.readDirectory(absolutePath, path, reachableInside);
        }
      }
    } finally {
      if (locked) {
        chmodSync(directory, mode);
      }
    }
  }

  removeBoltDirectory() {
    for (const path of this.nodes.keys()) {
      if (isUnder(path, config.PACKAGE_BOLT_DIRECTORY)) {
        this.nodes.delete(path);
      }
    }
    for (let parent = dirname(config.PACKAGE_BOLT_DIRECTORY); parent !== '.'; parent = dirname(parent)) {
      if (![...this.nodes.keys()].some(path => path.startsWith(parent + '/'))) {
        this.nodes.delete(parent);
      }
    }
  }

  add(path, node) {
    this.nodes.set(path, node);
  }

  get(path) {
    return this.nodes.get(path);
  }

  getPaths() {
    return [...this.nodes.keys()].sort();
  }
}

exports.FileTree = FileTree;
