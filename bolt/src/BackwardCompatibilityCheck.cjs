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

const { dirname } = require('node:path');
const { throwIfAny } = require('./utils.cjs');
const { Guarantees } = require('./Guarantees.cjs');
const { FileTree } = require('./FileTree.cjs');
const { Version } = require('./Version.cjs');

function isFileOrSymlink(node) {
  return node.type === 'file' || node.type === 'symlink';
}

function getForbiddenMutableChange(baselineNode, newNode) {
  if (baselineNode.type !== newNode.type) {
    return isFileOrSymlink(baselineNode) && isFileOrSymlink(newNode)
      ? null
      : `${baselineNode.type} became ${newNode.type}`;
  }
  if (!baselineNode.isDirectory() && baselineNode.mode !== newNode.mode) {
    return `mode ${baselineNode.mode.toString(8)} became ${newNode.mode.toString(8)}`;
  }
  return null;
}

function formatHint(action, version, step) {
  const bump = version ? `: bump the version to ${version}` : '';
  return `If the change is intended, ${action}${bump}${step ? ` and ${step}` : ''}.`;
}

class BackwardCompatibilityCheck {
  constructor(baselinePkg, newPkg, { releaseType, baselineGiven = false } = {}) {
    this.baselinePkg = baselinePkg;
    this.newPkg = newPkg;
    this.releaseType = releaseType;
    this.baselineGiven = baselineGiven;
    this.baselineGuarantees = baselinePkg.getGuarantees();
    this.newGuarantees = newPkg.getGuarantees();
    this.newVersion = Version.parse(newPkg.getVersion());
    this.isPatchRelease = releaseType
      ? releaseType === 'patch'
      : !this.newVersion || this.newVersion.patch > 0 || newPkg.getVersion() === baselinePkg.getVersion();
  }

  run() {
    const baselineName = this.baselinePkg.getDisplayName();
    const newName = this.newPkg.getDisplayName();
    if (!this.baselineGuarantees && !this.isPatchRelease) {
      console.log(`Compatibility check skipped: the baseline ${baselineName} embeds no guarantees file.`);
      return;
    }
    console.log(`Checking compatibility of ${newName} against ${baselineName}...`);

    const pathViolations = this.baselineGuarantees ? this.getPathViolations() : [];
    throwIfAny([...this.getGuaranteesFileViolations(), ...pathViolations.map(violation => violation.text)],
      `Compatibility check failed: ${newName} is not a compatible update of ${baselineName}`, 'violation',
      this.getHint(pathViolations.some(violation => violation.breaking)));
    console.log(`Compatibility check passed: ${newName} is a compatible update of ${baselineName}.`);
  }

  getHint(breaking) {
    if (breaking || this.newVersion?.major === 0) {
      const options = this.releaseType ? '--baseline and --baseline-type' : '--baseline';
      return formatHint('start a new range', this.newVersion?.getNextBreakingVersion(),
        this.baselineGiven && `build it without ${options}`);
    }
    return formatHint('make a minor release', this.newVersion?.getNextMinorVersion(),
      (this.releaseType || !this.newVersion) && 'build it with --baseline-type=minor');
  }

  getGuaranteesFileViolations() {
    if (!this.isPatchRelease) {
      return [];
    }
    const changes = this.baselineGuarantees
      ? this.baselineGuarantees.getEntryChanges(this.newGuarantees)
      : ['guarantees file added'];
    return changes.map(change => `${change}, but a patch release keeps the guarantees file of its baseline`);
  }

  getPathViolations() {
    const paths = [...new Set([...this.baselinePkg.getTree().getPaths(), ...this.newPkg.getTree().getPaths()])].sort();
    const reasons = new Map();
    const violations = [];
    for (const path of paths) {
      const reason = this.getViolationFor(path);
      if (reason) {
        reasons.set(path, reason);
        if (!this.isCoveredByParent(path, reason, reasons.get(dirname(path)))) {
          const text = `${FileTree.getText(path)}: ${reason}`;
          violations.push({ text, breaking: Boolean(this.getBaselineNode(path)) });
        }
      }
    }
    return violations;
  }

  isCoveredByParent(path, reason, parentReason) {
    if (!parentReason) {
      return false;
    }
    const parent = dirname(path);
    const removedWithParent = !this.getNewNode(path) && !this.getNewNode(parent)?.isDirectory();
    const addedWithParent = !this.getBaselineNode(path) && !this.getBaselineNode(parent)?.isDirectory();
    return reason === parentReason || removedWithParent || addedWithParent;
  }

  getBaselineNode(path) {
    return this.baselinePkg.getTree().get(path);
  }

  getNewNode(path) {
    return this.newPkg.getTree().get(path);
  }

  getViolationFor(path) {
    const baselineNode = this.getBaselineNode(path);
    const newNode = this.getNewNode(path);
    const pathText = FileTree.getText(path);
    const baselineCls = this.baselineGuarantees.getClassOf(pathText);

    if (!baselineNode) {
      return this.getAddedViolation(baselineCls);
    }
    if (!newNode) {
      return this.getRemovedViolation(baselineCls);
    }
    return this.getChangedViolation(baselineCls, baselineNode, newNode) ??
      this.getClassChangeViolation(baselineCls, this.newGuarantees.getClassOf(pathText));
  }

  getAddedViolation(baselineCls) {
    if (this.isPatchRelease && baselineCls !== 'unstable') {
      return 'added, but a patch release adds paths only under the unstable entries of the baseline';
    }
    return null;
  }

  getRemovedViolation(cls) {
    return cls === 'unstable' ? null : `${cls} path removed`;
  }

  getChangedViolation(cls, baselineNode, newNode) {
    if (cls === 'unstable') {
      return null;
    }
    const change = cls === 'stable'
      ? baselineNode.describeChange(newNode)
      : getForbiddenMutableChange(baselineNode, newNode);
    return change && `${cls} path changed: ${change}`;
  }

  getClassChangeViolation(baselineCls, newCls) {
    return Guarantees.isWeaker(newCls, baselineCls) ? `${baselineCls} became ${newCls}` : null;
  }
}

exports.BackwardCompatibilityCheck = BackwardCompatibilityCheck;
