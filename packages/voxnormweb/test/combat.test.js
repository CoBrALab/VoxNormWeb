// ComBat harmonization before scoring (issue #41): the .npz reader, the
// correction against VoxNorm's own apply_correction (the committed reference
// from validation/make_combat_reference.py), the levels harmonized maps are
// scored at, and scoreMap with a ComBat model on a generated store.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CombatBatchError, combatCovariates, harmonize, loadCombatModel, readNpy } from "../src/combat/index.js";
import { applyLevels, COMBAT_LEVELS, combatLevels } from "../src/model-store/design.js";
import { sexLevel } from "../src/model.js";
import { openFolderStore } from "../src/node.js";
import { zmapCpu } from "../src/predictor/kernel.js";
import { scoreMap } from "../src/score.js";
import { loadSubjectMap } from "../src/subject-image/index.js";
import { npyBytes, syntheticCombatModel, syntheticMap, syntheticModel, syntheticParams, syntheticTissue, writeSyntheticStore } from "../src/synthetic-store.js";

const REFERENCE = new URL("./reference/combat/", import.meta.url);
const reference = JSON.parse(readFileSync(new URL("reference.json", REFERENCE), "utf8"));
const referenceModel = () => loadCombatModel(new Uint8Array(readFileSync(new URL(reference.model, REFERENCE))), { marker: reference.marker });

test("a model VoxNorm's save_model wrote reads back whole", async () => {
  const model = await referenceModel();
  assert.deepEqual(model.batches, reference.batches);
  assert.deepEqual(model.bioNames, ["age", "sex"]);
  assert.equal(model.nVox, reference.n_vox);
  assert.equal(model.meta.format, 1);
  assert.equal(model.gammaStar.length, reference.batches.length * reference.n_vox);
  assert.equal(model.valid.length, reference.n_vox);
});

test("harmonize matches VoxNorm's apply_correction exactly", async () => {
  const model = await referenceModel();
  let changed = 0;
  for (const scan of reference.scans) {
    const { y } = harmonize(model, Float64Array.from(scan.y), { batch: scan.batch, covariates: { age: scan.age, sex: scan.sex } });
    for (let v = 0; v < y.length; v++) {
      assert.equal(y[v], scan.expected[v], `${scan.batch} voxel ${v}`);
      if (scan.expected[v] !== scan.y[v]) changed++;
    }
  }
  assert.ok(changed > 100, `only ${changed} values corrected in the reference`);
});

test("harmonize leaves left-out voxels and missing values alone, and does not change its input", async () => {
  const model = await referenceModel();
  const scan = reference.scans[0];
  const y = Float64Array.from(scan.y);
  const before = Float64Array.from(y);
  const result = harmonize(model, y, { batch: scan.batch, covariates: scan });
  assert.deepEqual(y, before);
  for (let v = 0; v < y.length; v++) {
    if (!model.valid[v] || y[v] === 0) assert.equal(result.y[v], y[v], `voxel ${v}`);
  }
  const missing = y.filter((value) => value === 0).length;
  const left = model.valid.filter((valid) => !valid).length;
  assert.equal(result.corrected, y.length - missing - left);
});

test("a voxel whose correction is not a finite number is not counted as corrected", async () => {
  const model = await referenceModel();
  const scan = reference.scans[0];
  const v = model.valid.findIndex((valid, i) => valid && scan.y[i] !== 0);
  model.sigma[v] = 0;
  const before = harmonize(await referenceModel(), Float64Array.from(scan.y), { batch: scan.batch, covariates: scan });
  const result = harmonize(model, Float64Array.from(scan.y), { batch: scan.batch, covariates: scan });
  assert.ok(!Number.isFinite(result.y[v]));
  assert.equal(result.corrected, before.corrected - 1);
});

test("a batch the model was not fit on is refused", async () => {
  const model = await referenceModel();
  assert.throws(() => harmonize(model, new Float64Array(model.nVox), { batch: "siteZ", covariates: { age: 60, sex: "male" } }), (error) => error instanceof CombatBatchError && /siteA, siteB, site_C_long, not siteZ/.test(error.message));
});

test("a map the model does not cover is refused", async () => {
  const model = await referenceModel();
  assert.throws(() => harmonize(model, new Float64Array(model.nVox + 1), { batch: "siteA", covariates: { age: 60, sex: "male" } }), /covers 40 voxels, the model store 41/);
});

test("covariates follow the prior's bio_names: sex 0 female, 1 male", () => {
  assert.deepEqual([...combatCovariates(["age", "sex"], { age: 61.5, sex: "female" })], [61.5, 0]);
  assert.deepEqual([...combatCovariates(["Sex", "Age"], { age: 70, sex: "male" })], [1, 70]);
});

test("the model's format and marker are checked", async () => {
  const model = syntheticModel({ markers: ["FA"] });
  await assert.rejects(loadCombatModel(syntheticCombatModel(model, "FA", { format: 2 }), { marker: "FA" }), /format 2; VoxNormWeb reads format 1/);
  await assert.rejects(loadCombatModel(syntheticCombatModel(model, "FA", { metaMarker: "MD" }), { marker: "FA", label: "FA.npz" }), /FA.npz is the ComBat model for MD, not FA/);
  await assert.rejects(loadCombatModel(new Uint8Array([1, 2, 3]), { marker: "FA" }), /not a readable .npz archive/);
  const read = await loadCombatModel(syntheticCombatModel(model, "FA", { batches: ["a", "bb"] }), { marker: "FA" });
  assert.deepEqual(read.batches, ["a", "bb"]);
  assert.equal(read.nVox, model.nVox);
});

test("readNpy reads Fortran-order arrays in C order, and refuses other dtypes", () => {
  const bytes = npyBytes([1, 4, 2, 5, 3, 6], [2, 3], "<f8");
  /** The same array with `from` in its header replaced by `to`, of the same length. */
  const patch = (from, to) => {
    const at = new TextDecoder("latin1").decode(bytes.subarray(0, 64)).indexOf(from);
    const patched = Uint8Array.from(bytes);
    patched.set(new TextEncoder().encode(to), at);
    return patched;
  };
  assert.deepEqual([...readNpy(bytes).data], [1, 4, 2, 5, 3, 6]);
  // Stored column by column: (1, 4), (2, 5), (3, 6) are the columns, so the rows are 1 2 3 and 4 5 6.
  assert.deepEqual([...readNpy(patch("False", "True ")).data], [1, 2, 3, 4, 5, 6]);
  assert.throws(() => readNpy(patch("<f8", "<i8"), "x"), /x: dtype <i8 is not supported/);
});

test("harmonized maps are scored at Scanner=Other where the store has it, else applyLevels's", () => {
  const ukb = ["Scanner=cheadle", "Scanner=newcastle", "Scanner=reading", "Sequence=UKB", "Sex=0", "Sex=1"];
  const totals = [5, 3, 2, 10, 6, 4];
  assert.deepEqual(combatLevels(ukb, totals, "0"), applyLevels(ukb, totals, "0"));
  assert.deepEqual(combatLevels(ukb, totals, "1"), { Sex: "1", Scanner: "cheadle", Sequence: "UKB" });
  const extended = [...ukb.slice(0, 3), "Scanner=Other", ...ukb.slice(3)];
  assert.deepEqual(combatLevels(extended, [5, 3, 2, 1, 10, 6, 4], "0"), { Sex: "0", Scanner: COMBAT_LEVELS.Scanner, Sequence: "UKB" });
});

test("scoreMap with ComBat scores the harmonized map at combatLevels", async () => {
  const dir = await mkdtemp(join(tmpdir(), "voxnormweb-combat-"));
  try {
    const model = syntheticModel({ markers: ["FA"] });
    await writeSyntheticStore(join(dir, "store"), model);
    const store = await openFolderStore(join(dir, "store"));
    const tissue = syntheticTissue(model);
    const { bytes, y } = syntheticMap(model, "FA");
    const map = await loadSubjectMap("sub-01_FA.nii", bytes);
    const covariates = { age: 66, sex: "male" };
    const combat = { model: await loadCombatModel(syntheticCombatModel(model, "FA"), { marker: "FA" }), batch: "siteB" };
    const tissueValues = { probCSF: tissue.probCSF.p, probWM: tissue.probWM.p };
    const result = await scoreMap({ store, map, marker: "FA", covariates, tissue: tissueValues, combat });

    const harmonized = harmonize(combat.model, y, { batch: combat.batch, covariates });
    const params = syntheticParams(model, "FA");
    const levels = combatLevels(params.beLevelColumns, params.levelTotals, sexLevel(covariates.sex));
    const expected = await zmapCpu(params, { age: covariates.age, levels, tissue: tissueValues }, harmonized.y);
    assert.deepEqual(result.levels, levels);
    assert.deepEqual(result.z, expected.z);
    assert.equal(result.harmonized.batch, "siteB");
    assert.equal(result.harmonized.corrected, harmonized.corrected);
    assert.ok(harmonized.corrected > 0.7 * model.nVox);

    // The z-map differs from the uncorrected one.
    const plain = await scoreMap({ store, map, marker: "FA", covariates, tissue: tissueValues });
    assert.equal(plain.harmonized, null);
    assert.notDeepEqual(plain.z, result.z);

    await assert.rejects(scoreMap({ store, map, marker: "FA", covariates, tissue: tissueValues, combat: { ...combat, batch: "siteC" } }), CombatBatchError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
