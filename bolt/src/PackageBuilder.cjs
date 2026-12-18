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

const { lstatSync, readFileSync, mkdirSync, writeFileSync, openSync, closeSync } = require('node:fs');
const { join, dirname, posix } = require('node:path');
const config = require('./config.cjs');
const { exec, execv, removeUnder, resolveUnder, touchUnder, isUnder } = require('./utils.cjs');

const SYNC_FLAGS = ['-rlpgoDX'];

class PackageBuilder {
  static appendGuarantees(archive, guarantees, workDir) {
    const stageDir = join(workDir, 'guarantees');
    const file = join(stageDir, config.PACKAGE_GUARANTEES_PATH);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, guarantees.toText());

    const tarFile = join(workDir, 'content-with-guarantees.tar');
    const fd = openSync(tarFile, 'w');
    try {
      execv('gzip', ['-dcf', archive], { stdio: ['ignore', fd, 'pipe'] });
    } finally {
      closeSync(fd);
    }
    const boltDirectory = config.PACKAGE_BOLT_DIRECTORY;
    const names = execv('tar', ['-tf', tarFile], { maxBuffer: Infinity }).split('\n');
    const paths = new Set(names.map(name => posix.normalize(`/${name}/`).slice(1, -1)));
    if ([...paths].some(path => isUnder(path, boltDirectory))) {
      throw new Error(`${archive} contains ${boltDirectory}, which is reserved for bolt. ` +
        'Remove it from the content: bolt make adds the guarantees file there.');
    }
    const directories = [];
    for (let directory = boltDirectory; directory !== '.'; directory = dirname(directory)) {
      if (!paths.has(directory)) {
        directories.unshift(directory);
      }
    }
    const entryOptions = ['--owner=0', '--group=0', '--numeric-owner', '--mtime=@0', '-C', stageDir];
    execv('tar', ['rf', tarFile, ...entryOptions, '--mode=0755', '--no-recursion', ...directories]);
    execv('tar', ['rf', tarFile, ...entryOptions, '--mode=0644', config.PACKAGE_GUARANTEES_PATH]);
    execv('gzip', ['-n', tarFile]);
    return `${tarFile}.gz`;
  }

  static removeExcluded(rootfs, exclude) {
    for (const path of exclude) {
      if (!removeUnder(rootfs, path)) {
        console.warn(`Excluded path not found, skipping: ${path}`);
      }
    }
  }

  constructor(workDir) {
    this.workDir = workDir;
    exec(`umoci init --layout ${this.workDir}/oci`);
    exec(`umoci new --image ${this.workDir}/oci`);
    this.initialized = false;
  }

  merge(rootfs, override = []) {
    if (this.initialized) {
      const touched = [];
      for (const path of override) {
        if (touchUnder(rootfs, path)) {
          touched.push(path);
        } else {
          console.warn(`Override path not found, skipping: ${path}`);
        }
      }
      execv('rsync', [...SYNC_FLAGS, '-c', '--', `${rootfs}/`, join(this.workDir, 'bundle', 'rootfs')]);
      this.resync(rootfs, touched, [...SYNC_FLAGS, '-t']);
      exec(`umoci repack --refresh-bundle --image ${this.workDir}/oci ${this.workDir}/bundle`);
    } else {
      exec(`umoci insert --rootless --image ${this.workDir}/oci ${rootfs} /`);
      exec(`umoci unpack --rootless --image ${this.workDir}/oci ${this.workDir}/bundle`);
      this.initialized = true;
    }
  }

  resync(rootfs, paths, flags) {
    const bundleRoot = join(this.workDir, 'bundle', 'rootfs');
    for (const path of paths) {
      const source = resolveUnder(rootfs, path);
      const dest = resolveUnder(bundleRoot, path);
      if (!source || !dest || !lstatSync(source, { throwIfNoEntry: false })?.isDirectory()) {
        console.warn(`Resync path not found, skipping: ${path}`);
        continue;
      }
      execv('rsync', [...flags, '--', `${source}/`, dest]);
    }
  }

  finish(layer) {
    exec(`umoci gc --layout=${this.workDir}/oci`);
    const index = JSON.parse(readFileSync(`${this.workDir}/oci/index.json`));
    const [manifestAlgo, manifestDigest] = index.manifests[0].digest.split(':');
    const manifest = JSON.parse(readFileSync(`${this.workDir}/oci/blobs/${manifestAlgo}/${manifestDigest}`));
    const [layerAlgo, layerDigest] = manifest.layers[manifest.layers.length - 1].digest.split(':');
    exec(`cp ${this.workDir}/oci/blobs/${layerAlgo}/${layerDigest} ${layer}`);
  }
}

exports.PackageBuilder = PackageBuilder;
