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

const { readdirSync, lstatSync, chmodSync } = require('node:fs');
const { dirname } = require('node:path');
const config = require('./config.cjs');
const { isUnder } = require('./utils.cjs');

const MODE_MASK = 0o7777;
const READ_AND_SEARCH = 0o500;

function getPathText(bytes) {
  const text = bytes.toString();
  if (Buffer.from(text).equals(bytes)) {
    return text;
  }
  return [...bytes].map(byte => (byte < 0x80 ? String.fromCharCode(byte) : `\\x${byte.toString(16)}`)).join('');
}

class FileNode {
  static fromDisk(absolutePath) {
    const stat = lstatSync(absolutePath);
    const mode = stat.mode & MODE_MASK;
    if (stat.isSymbolicLink()) {
      return new FileNode('symlink', mode);
    }
    if (stat.isDirectory()) {
      return new FileNode('directory', mode);
    }
    if (stat.isFile()) {
      return new FileNode('file', mode);
    }
    return new FileNode('special', mode);
  }

  constructor(type, mode) {
    this.type = type;
    this.mode = mode;
  }

  isDirectory() {
    return this.type === 'directory';
  }
}

class FileTree {
  static read(rootDir) {
    const tree = new FileTree();
    tree.readDirectory(Buffer.from(rootDir), '');
    tree.removeBoltDirectory();
    return tree;
  }

  constructor() {
    this.nodes = new Map();
  }

  readDirectory(directory, relative) {
    const mode = lstatSync(directory).mode & MODE_MASK;
    const locked = (mode & READ_AND_SEARCH) !== READ_AND_SEARCH;
    if (locked) {
      chmodSync(directory, mode | READ_AND_SEARCH);
    }
    try {
      for (const name of readdirSync(directory, { encoding: 'buffer' })) {
        const absolutePath = Buffer.concat([directory, Buffer.from('/'), name]);
        const path = relative ? `${relative}/${getPathText(name)}` : getPathText(name);
        if (this.nodes.has(path)) {
          throw new Error(`Two file names read as the same path: ${path}`);
        }
        const node = FileNode.fromDisk(absolutePath);
        this.nodes.set(path, node);
        if (node.isDirectory()) {
          this.readDirectory(absolutePath, path);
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

  getPaths() {
    return [...this.nodes.keys()].sort();
  }
}

exports.FileTree = FileTree;
