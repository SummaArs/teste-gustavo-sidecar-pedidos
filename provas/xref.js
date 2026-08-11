// Cruza central.process.json contra central.domain.json: toda model/campo citado existe?
const path = require("node:path");
const raiz = path.resolve(__dirname, "..");
const domain = require(path.join(raiz, "backend/central.domain.json"));
const proc = require(path.join(raiz, "backend/central.process.json"));

const models = new Map(domain.models.map((m) => [m.name, new Set(Object.keys(m.fields))]));
const problems = [];
const ok = [];

function hasField(model, field) {
  return models.has(model) && (models.get(model).has(field) || field === "_id");
}
function checkField(model, field, where) {
  if (!hasField(model, field)) problems.push(`${where}: ${model}.${field} não existe no domínio`);
  else ok.push(`${where}: ${model}.${field}`);
}
function walkExpr(node, model, where) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => walkExpr(n, model, where));
  if (typeof node.field === "string") checkField(model, node.field, where);
  if (Array.isArray(node.args)) node.args.forEach((a) => walkExpr(a, model, where));
}

for (const [modelName, cfg] of Object.entries(proc.models)) {
  if (!models.has(modelName)) { problems.push(`models.${modelName}: model inexistente`); continue; }

  const wf = cfg.workflow;
  if (wf) {
    checkField(modelName, wf.stageField, `${modelName}.workflow.stageField`);
    const stageValues = new Set(domain.models.find((m) => m.name === modelName).fields[wf.stageField]?.values ?? []);
    const declared = new Set();
    for (const t of wf.transitions ?? []) { declared.add(t.from); declared.add(t.to); }
    for (const s of [...declared, ...(wf.initialStages ?? []), wf.defaultStage]) {
      if (s && !stageValues.has(s)) problems.push(`${modelName}.workflow: etapa "${s}" não está no enum ${wf.stageField}`);
    }
    (wf.transitions ?? []).forEach((t, i) => walkExpr(t.when, modelName, `${modelName}.transitions[${i}].when`));
    for (const [stage, fields] of Object.entries(wf.lockedFieldsByStage ?? {})) {
      if (!stageValues.has(stage)) problems.push(`${modelName}.lockedFieldsByStage: etapa "${stage}" fora do enum`);
      fields.forEach((f) => checkField(modelName, f, `${modelName}.lockedFieldsByStage.${stage}`));
    }
    for (const entry of wf.onEnter ?? []) {
      if (!stageValues.has(entry.stage)) problems.push(`${modelName}.onEnter: etapa "${entry.stage}" fora do enum`);
      for (const [f, v] of Object.entries(entry.set ?? {})) {
        checkField(modelName, f, `${modelName}.onEnter.${entry.stage}.set`);
        const def = domain.models.find((m) => m.name === modelName).fields[f];
        if (def?.kind === "enum" && !def.values.includes(v))
          problems.push(`${modelName}.onEnter.${entry.stage}: valor "${v}" fora do enum de ${f}`);
      }
    }
  }

  for (const b of cfg.bindings ?? []) {
    checkField(modelName, b.field, `${modelName}.bindings.field`);
    if (!models.has(b.sourceModel)) { problems.push(`${modelName}.bindings.${b.field}: sourceModel ${b.sourceModel} inexistente`); continue; }
    if (b.kind === "aggregate") {
      checkField(b.sourceModel, b.foreignField, `${modelName}.bindings.${b.field}.foreignField`);
      if (b.sourceField) checkField(b.sourceModel, b.sourceField, `${modelName}.bindings.${b.field}.sourceField`);
    } else if (b.kind === "lookup") {
      checkField(modelName, b.localField, `${modelName}.bindings.${b.field}.localField`);
      checkField(b.sourceModel, b.sourceField, `${modelName}.bindings.${b.field}.sourceField`);
      (b.watchFields ?? []).forEach((f) => checkField(b.sourceModel, f, `${modelName}.bindings.${b.field}.watchFields`));
    }
  }

  for (const dp of cfg.deleteProtection ?? []) {
    if (!models.has(dp.sourceModel)) problems.push(`${modelName}.deleteProtection: sourceModel ${dp.sourceModel} inexistente`);
    else checkField(dp.sourceModel, dp.foreignField, `${modelName}.deleteProtection.foreignField`);
  }

  for (const inv of cfg.atomicInvariants ?? []) {
    checkField(modelName, inv.sourceField, `${modelName}.atomicInvariants.sourceField`);
    checkField(modelName, inv.parentLocalField, `${modelName}.atomicInvariants.parentLocalField`);
    if (!models.has(inv.parentModel)) problems.push(`${modelName}.atomicInvariants: parentModel ${inv.parentModel} inexistente`);
    else checkField(inv.parentModel, inv.parentField, `${modelName}.atomicInvariants.parentField`);
  }
}

// campos derivados não podem ser readonly sem computed (viraria immutable no Mongoose)
for (const [modelName, cfg] of Object.entries(proc.models)) {
  const fields = domain.models.find((m) => m.name === modelName)?.fields ?? {};
  for (const b of cfg.bindings ?? []) {
    const def = fields[b.field];
    if (def?.readonly && !def.computed) problems.push(`${modelName}.${b.field}: readonly sem computed trava o recálculo do Core`);
  }
}

console.log(`${ok.length} referências conferidas`);
if (problems.length) { console.error("PROBLEMAS:\n" + problems.map((p) => " - " + p).join("\n")); process.exit(1); }
console.log("0 problemas — process x domain cruzados");
