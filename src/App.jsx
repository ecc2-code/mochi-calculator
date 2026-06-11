import { useState, useCallback, useEffect } from "react";

// ── Constants ──────────────────────────────────────────────────────────────
const COLORS = {
  teal: "#528e86", tealLight: "#6aada4", tealDark: "#3d6e68",
  dark: "#26302f", darkMid: "#3a4947",
  blush: "#cb929a", burgundy: "#922b42", coral: "#d14f58", orange: "#C24A1F",
  cream: "#f5f0eb", offWhite: "#faf7f4", muted: "#8a9e9b",
};
const PHASES = ["starter", "maintenance", "target"];
const PHASE_COLORS = { starter: COLORS.teal, maintenance: COLORS.orange, target: COLORS.burgundy };

const UNIT_TYPES = ["Tablet","Capsule","Softgel","Soft chew","Scoop","Drop","Teaspoon","Other"];
const AMOUNT_UNITS = ["mg","mcg","g","IU","ml"];

// New supplement data model
const DEFAULT_SUPPLEMENT = {
  id: null,
  name: "",
  unitType: "Capsule",           // physical unit (Tablet, Scoop, etc.)
  unitTypeOther: "",             // if unitType === "Other"
  isCompound: false,             // single vs multi-ingredient
  // Label info
  servingUnits: "",              // e.g. 2 (tablets per serving)
  servingAmount: "",             // e.g. 1400
  servingAmountUnit: "mg",       // e.g. mg
  // Derived (calculated): mgPerUnit = servingAmount / servingUnits
  // Compound-only
  activeIngredients: [],         // [{ id, name, amount, unit }]
  servingWeight: "",             // optional total weight e.g. 2.5
  servingWeightUnit: "g",
  // Phases — each stores { unitCount, amountVal, amountUnit, inputMode: "units"|"amount" }
  phases: {
    starter:     { unitCount: "", amountVal: "", inputMode: "units" },
    maintenance: { unitCount: "", amountVal: "", inputMode: "units" },
    target:      { unitCount: "", amountVal: "", inputMode: "units" },
  },
  currentPhase: "starter",
  notes: "",
};

const RATIOS = { protein: 0.70, organs: 0.06, veggies: 0.24 };
const MEALS_PER_DAY = 3;
const TOTAL_OZ_PER_DAY = 8;
const OZ_PER_MEAL = TOTAL_OZ_PER_DAY / MEALS_PER_DAY;
const STORAGE_KEY_SUPPS = "mochi_supps";
const STORAGE_KEY_BATCH = "mochi_batch";

// ── Cloud storage ──────────────────────────────────────────────────────────
async function cloudGet(key) {
  try { const r = localStorage.getItem(key); return r ? JSON.parse(r) : null; }
  catch { return null; }
}
async function cloudSet(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}
function useCloudState(key, fallback) {
  const [value, setValue] = useState(fallback);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    cloudGet(key).then(stored => { if (stored !== null) setValue(stored); setLoaded(true); });
  }, [key]);
  const update = useCallback(async (v) => {
    setValue(prev => { const next = typeof v === "function" ? v(prev) : v; cloudSet(key, next); return next; });
  }, [key]);
  return [value, update, loaded];
}

// ── Supplement math helpers ────────────────────────────────────────────────
function mgPerUnit(supp) {
  const s = parseFloat(supp.servingUnits);
  const a = parseFloat(supp.servingAmount);
  if (!s || !a || s <= 0) return null;
  return a / s;
}

// Given a phase, return { unitCount, amountVal } fully resolved
function resolvePhase(supp, phase) {
  const p = supp.phases?.[phase];
  if (!p) return { unitCount: null, amountVal: null };
  const mpu = mgPerUnit(supp);
  if (p.inputMode === "units") {
    const uc = parseFloat(p.unitCount);
    if (!uc) return { unitCount: null, amountVal: null };
    const av = mpu ? uc * mpu : null;
    return { unitCount: uc, amountVal: av };
  } else {
    const av = parseFloat(p.amountVal);
    if (!av) return { unitCount: null, amountVal: null };
    const uc = mpu ? av / mpu : null;
    return { unitCount: uc, amountVal: av };
  }
}

// Daily dose in units for batch math
function dailyUnits(supp) {
  const { unitCount } = resolvePhase(supp, supp.currentPhase);
  return unitCount;
}

function calcBatchUnits(supp, batchDays) {
  const daily = dailyUnits(supp);
  if (!daily || !batchDays) return null;
  return daily * batchDays;
}

// ── Display label for a supplement unit type ───────────────────────────────
function unitLabel(supp) {
  return supp.unitType === "Other" ? (supp.unitTypeOther || "unit") : supp.unitType;
}

// ── Other pure helpers ─────────────────────────────────────────────────────
function uid() { return Math.random().toString(36).slice(2, 10); }

function roundDisplay(n) {
  if (n === null || n === undefined) return "—";
  const r = Math.round(n * 4) / 4;
  return r % 1 === 0 ? r.toFixed(0) : r.toFixed(2).replace(/0+$/, "");
}

function fmtOz(oz) {
  if (!oz || isNaN(oz)) return "—";
  if (oz >= 16) {
    const lbs = Math.floor(oz / 16);
    const remOz = oz % 16;
    if (remOz < 0.005) return `${lbs} lb${lbs !== 1 ? "s" : ""}`;
    return `${lbs} lb${lbs !== 1 ? "s" : ""} ${remOz.toFixed(2)} oz`;
  }
  return `${oz.toFixed(2)} oz`;
}

function fmtLbsInput(decimalLbs) {
  const val = parseFloat(decimalLbs);
  if (!val || isNaN(val)) return "";
  const lbs = Math.floor(val);
  const remOz = (val - lbs) * 16;
  if (remOz < 0.005) return `${lbs} lb${lbs !== 1 ? "s" : ""}`;
  return `${lbs} lb${lbs !== 1 ? "s" : ""} ${remOz.toFixed(1)} oz`;
}

function fracLabel(decimal) {
  if (decimal < 0.05) return null;
  if (decimal < 0.2)  return "⅛";
  if (decimal < 0.37) return "¼";
  if (decimal < 0.58) return "½";
  if (decimal < 0.79) return "¾";
  if (decimal < 0.95) return "⅞";
  return null;
}

function calcBatch(proteinLbs) {
  const proteinOzTotal = parseFloat(proteinLbs) * 16;
  if (!proteinOzTotal || proteinOzTotal <= 0) return null;
  const totalFoodOz = proteinOzTotal / RATIOS.protein;
  const organsOz    = totalFoodOz * RATIOS.organs;
  const veggiesOz   = totalFoodOz * RATIOS.veggies;
  const batchDays   = totalFoodOz / TOTAL_OZ_PER_DAY;
  const fullMeals   = Math.floor(batchDays * MEALS_PER_DAY);
  const fullDays    = Math.floor(batchDays);
  const remainderOz = (batchDays - fullDays) * TOTAL_OZ_PER_DAY;
  const partialDayFullMeals = Math.floor(remainderOz / OZ_PER_MEAL);
  const leftoverOz  = remainderOz - partialDayFullMeals * OZ_PER_MEAL;
  return {
    proteinOz: proteinOzTotal, organsOz, veggiesOz, totalFoodOz,
    batchDays, fullMeals, fullDays,
    hasPartialDay: remainderOz > 0.01,
    partialDayFullMeals, partialMealFrac: leftoverOz / OZ_PER_MEAL, remainderOz,
  };
}

function partialDayLabel(batch) {
  if (!batch.hasPartialDay) return "None — exact";
  const { partialDayFullMeals: m, partialMealFrac: f } = batch;
  const frac = fracLabel(f);
  if (!frac && m === 0) return "< ⅛ meal (trace)";
  if (!frac) return `${m} full meal${m !== 1 ? "s" : ""}`;
  if (m === 0) return `${frac} meal`;
  return `${m} full meal${m !== 1 ? "s" : ""} + ${frac} meal`;
}

function batchDurationLabel(batch) {
  if (!batch) return "—";
  const d = batch.fullDays;
  const partial = batch.hasPartialDay ? partialDayLabel(batch) : null;
  if (!partial) return `${d} day${d !== 1 ? "s" : ""} (exact)`;
  return `${d} day${d !== 1 ? "s" : ""} · ${partial}`;
}

// ── Main App ───────────────────────────────────────────────────────────────
export default function App() {
  const [supplements, setSupplements, suppsLoaded] = useCloudState(STORAGE_KEY_SUPPS, []);
  const [batchProteinLbs, setBatchProteinLbs, batchLoaded] = useCloudState(STORAGE_KEY_BATCH, "2");
  const [editing, setEditing]   = useState(null);
  const [form, setForm]         = useState({ ...DEFAULT_SUPPLEMENT });
  const [tab, setTab]           = useState("dashboard");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [importError, setImportError] = useState(null);
  const [saveStatus, setSaveStatus]   = useState(null);

  const loaded = suppsLoaded && batchLoaded;
  const batch  = calcBatch(batchProteinLbs);
  const batchDays = batch?.batchDays || 0;

  async function withSaveStatus(fn) {
    setSaveStatus("saving"); await fn();
    setSaveStatus("saved"); setTimeout(() => setSaveStatus(null), 1800);
  }

  function openNew() {
    setForm({ ...DEFAULT_SUPPLEMENT, id: uid(),
      phases: { starter: { unitCount:"", amountVal:"", inputMode:"units" },
                maintenance: { unitCount:"", amountVal:"", inputMode:"units" },
                target: { unitCount:"", amountVal:"", inputMode:"units" } },
      activeIngredients: [] });
    setEditing("new"); setTab("supplements");
  }
  function openEdit(s) { setForm({ ...s }); setEditing(s.id); setTab("supplements"); }

  async function saveForm() {
    if (!form.name.trim()) return;
    await withSaveStatus(async () => {
      if (editing === "new") setSupplements(p => [...p, form]);
      else setSupplements(p => p.map(s => s.id === form.id ? form : s));
    });
    setEditing(null);
  }

  function cancelEdit() { setEditing(null); }

  async function deleteSupp(id) {
    await withSaveStatus(async () => setSupplements(p => p.filter(s => s.id !== id)));
    setConfirmDelete(null); if (editing === id) setEditing(null);
  }

  async function setPhase(id, phase) {
    await withSaveStatus(async () =>
      setSupplements(p => p.map(s => s.id === id ? { ...s, currentPhase: phase } : s))
    );
  }

  async function handleBatchChange(val) {
    await withSaveStatus(async () => setBatchProteinLbs(val));
  }

  const [exportText, setExportText] = useState(null);
  const [copyConfirm, setCopyConfirm] = useState(false);

  async function exportData() {
    const json = JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), supplements, batchProteinLbs }, null, 2);
    const fileName = `mochi-supplements-${new Date().toISOString().slice(0,10)}.json`;

    // Try native share sheet first (iOS Safari 15.1+, Android Chrome)
    if (navigator.share && navigator.canShare) {
      try {
        const file = new File([json], fileName, { type: "application/json" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: "Mochi Supplement Backup" });
          return; // success — no need for fallback
        }
      } catch (e) {
        if (e.name === "AbortError") return; // user cancelled share sheet — do nothing
      }
    }

    // Fallback: desktop auto-download
    try {
      const dataUri = "data:application/json;charset=utf-8," + encodeURIComponent(json);
      const a = document.createElement("a");
      a.href = dataUri; a.download = fileName;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      return;
    } catch {}

    // Last resort: show copyable text box
    setExportText(json);
  }

  async function copyExportText() {
    if (!exportText) return;
    try {
      await navigator.clipboard.writeText(exportText);
      setCopyConfirm(true);
      setTimeout(() => setCopyConfirm(false), 2000);
    } catch {}
  }

  function importData(e) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = JSON.parse(ev.target.result);
        if (!data.supplements || !Array.isArray(data.supplements)) throw new Error();
        await withSaveStatus(async () => {
          setSupplements(data.supplements);
          if (data.batchProteinLbs) setBatchProteinLbs(data.batchProteinLbs);
        });
        setImportError(null);
      } catch { setImportError("That file doesn't look right. Make sure you're importing a Mochi backup file."); }
    };
    reader.readAsText(file); e.target.value = "";
  }

  function printBatchSheet() {
    if (!batch) return;
    const today = new Date().toLocaleDateString("en-US", { year:"numeric", month:"long", day:"numeric" });
    const suppRows = supplements.map(s => {
      const batchUnitCount = calcBatchUnits(s, batchDays);
      if (!batchUnitCount || batchUnitCount <= 0) return null;
      const rounded = roundDisplay(batchUnitCount);
      const exact   = batchUnitCount.toFixed(2);
      const exactNote = exact !== rounded ? `<span class="muted">(${exact} exact)</span>` : "";
      const ul = unitLabel(s);
      const { amountVal } = resolvePhase(s, s.currentPhase);
      const amtNote = amountVal ? `· ${amountVal.toFixed(1)}${s.servingAmountUnit}/day` : "";
      const noteHtml = s.notes ? `<br><span class="note">${s.notes}</span>` : "";
      return `<tr>
        <td class="check-col">☐</td>
        <td>${s.name}<br><span class="muted small">${rounded} ${ul}${rounded !== "1" ? "s" : ""}/batch ${amtNote} · <span class="phase phase-${s.currentPhase}">${s.currentPhase}</span></span>${noteHtml}</td>
        <td class="amount">${rounded} ${ul}${parseFloat(rounded) !== 1 ? "s" : ""} ${exactNote}</td>
      </tr>`;
    }).filter(Boolean).join("");

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>Mochi Batch Prep — ${today}</title>
<style>
* { box-sizing:border-box; margin:0; padding:0; }
body { font-family:Georgia,serif; color:#26302f; padding:40px 48px; max-width:680px; margin:0 auto; }
.header { border-bottom:3px solid #528e86; padding-bottom:14px; margin-bottom:24px; display:flex; justify-content:space-between; align-items:flex-end; }
.header h1 { font-size:22px; color:#528e86; letter-spacing:1px; }
.header .date { font-size:12px; color:#8a9e9b; font-style:italic; }
.meta { font-size:12px; color:#8a9e9b; margin-top:3px; }
.section-title { font-size:10px; letter-spacing:1.5px; text-transform:uppercase; color:#8a9e9b; margin-bottom:8px; margin-top:24px; }
.ingredients { width:100%; border-collapse:collapse; margin-bottom:8px; }
.ingredients td { padding:9px 12px; font-size:14px; border-bottom:1px solid #e8e0d8; }
.ingredients td:first-child { width:40%; font-weight:bold; }
.ingredients td:last-child { text-align:right; font-weight:bold; }
.ing-protein{color:#922b42;} .ing-organs{color:#C24A1F;} .ing-veggies{color:#528e86;}
.supps { width:100%; border-collapse:collapse; }
.supps td { padding:10px 8px; font-size:14px; border-bottom:1px solid #e8e0d8; vertical-align:middle; }
.check-col { width:28px; font-size:16px; color:#ccc; }
.amount { text-align:right; font-weight:bold; color:#528e86; white-space:nowrap; }
.muted{color:#8a9e9b;font-size:11px;} .small{font-size:11px;} .note{color:#528e86;font-size:11px;font-style:italic;}
.phase{font-weight:bold;} .phase-starter{color:#528e86;} .phase-maintenance{color:#C24A1F;} .phase-target{color:#922b42;}
.footer{margin-top:32px;padding-top:12px;border-top:1px solid #e0d8d0;font-size:11px;color:#8a9e9b;display:flex;justify-content:space-between;}
@media print { body{padding:24px 32px;} @page{margin:0.5in;size:letter portrait;} }
</style></head><body>
<div class="header">
  <div><h1>🐾 Mochi — Batch Prep Sheet</h1>
  <div class="meta">${fmtLbsInput(batchProteinLbs)} protein · ${batchDurationLabel(batch)} · ${batch.fullMeals} complete meals</div></div>
  <div class="date">${today}</div>
</div>
<div class="section-title">Ingredients to prep</div>
<table class="ingredients">
  <tr><td class="ing-protein">🥩 Protein</td><td class="ing-protein">${fmtOz(batch.proteinOz)}</td></tr>
  <tr><td class="ing-organs">🫀 Organs</td><td class="ing-organs">${fmtOz(batch.organsOz)}</td></tr>
  <tr><td class="ing-veggies">🥦 Veggies / mushrooms</td><td class="ing-veggies">${fmtOz(batch.veggiesOz)}</td></tr>
</table>
<div class="section-title">Supplements</div>
<table class="supps">${suppRows || '<tr><td colspan="3" style="color:#8a9e9b;font-style:italic;padding:12px 8px;">No supplements configured.</td></tr>'}</table>
<div class="footer"><span>Enlightened Canine Chronicles™</span><span>Printed ${today}</span></div>
<script>window.onload=()=>window.print();<\/script>
</body></html>`;
    const win = window.open("", "_blank");
    if (win) { win.document.write(html); win.document.close(); }
  }

  if (!loaded) return (
    <div style={{ minHeight:"100vh", background:COLORS.offWhite, display:"flex", alignItems:"center", justifyContent:"center", flexDirection:"column", gap:16 }}>
      <div style={{ fontSize:36 }}>🐾</div>
      <div style={{ color:COLORS.teal, fontSize:15, fontFamily:"Georgia, serif" }}>Loading Mochi's data…</div>
      <div style={{ color:COLORS.muted, fontSize:12, fontFamily:"Georgia, serif" }}>Syncing from cloud</div>
    </div>
  );

  return (
    <div style={{ minHeight:"100vh", background:COLORS.offWhite, fontFamily:"'Georgia', serif", color:COLORS.dark }}>
      {/* Nav */}
      <div style={{ background:COLORS.dark, padding:"20px 24px 0", borderBottom:`3px solid ${COLORS.teal}` }}>
        <div style={{ maxWidth:740, margin:"0 auto" }}>
          <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:4 }}>
            <span style={{ fontSize:22, color:COLORS.teal, fontWeight:"bold", letterSpacing:1 }}>🐾 Mochi</span>
            <span style={{ fontSize:13, color:COLORS.muted, fontStyle:"italic" }}>supplement & batch calculator</span>
            {saveStatus && (
              <span style={{ marginLeft:"auto", fontSize:11, color:saveStatus==="saved"?COLORS.teal:COLORS.muted, fontStyle:"italic" }}>
                {saveStatus==="saving" ? "Saving…" : "✓ Saved to cloud"}
              </span>
            )}
          </div>
          <div style={{ display:"flex", gap:2, marginTop:8 }}>
            {[["dashboard","Dashboard"],["supplements","Supplements"],["batch","Batch Settings"]].map(([id,label]) => (
              <button key={id} onClick={() => { setTab(id); if (id!=="supplements") setEditing(null); }}
                style={{ background:tab===id?COLORS.teal:"transparent", color:tab===id?"#fff":COLORS.muted,
                  border:"none", borderRadius:"6px 6px 0 0", padding:"8px 18px", cursor:"pointer",
                  fontSize:13, fontFamily:"inherit", letterSpacing:0.5 }}>{label}</button>
            ))}
          </div>
        </div>
      </div>

      <div style={{ maxWidth:740, margin:"0 auto", padding:"24px 16px" }}>

        {/* ── DASHBOARD ── */}
        {tab==="dashboard" && (
          <div>
            <BatchSummaryBar batch={batch} batchProteinLbs={batchProteinLbs} />
            {supplements.length===0 ? <EmptyState onAdd={openNew} /> : (
              <>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
                  <h2 style={{ margin:0, fontSize:16, color:COLORS.darkMid, fontWeight:"normal", letterSpacing:0.5 }}>
                    {supplements.length} supplement{supplements.length!==1?"s":""} · {batchDays>0?`${batchDays.toFixed(1)}-day batch`:"set protein weight →"}
                  </h2>
                  <div style={{ display:"flex", gap:8 }}>
                    <button onClick={printBatchSheet} disabled={!batch} style={btnStyle(COLORS.darkMid,true)}>🖨 Print</button>
                    <button onClick={openNew} style={btnStyle(COLORS.teal)}>+ Add</button>
                  </div>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                  {supplements.map(s => (
                    <DashCard key={s.id} supp={s} batchDays={batchDays}
                      onEdit={() => openEdit(s)} onPhaseChange={phase => setPhase(s.id, phase)} />
                  ))}
                </div>

              </>
            )}
          </div>
        )}

        {/* ── SUPPLEMENTS ── */}
        {tab==="supplements" && (
          <div>
            {editing ? (
              <SupplementForm form={form} setForm={setForm} onSave={saveForm} onCancel={cancelEdit} isNew={editing==="new"} />
            ) : (
              <>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:16 }}>
                  <h2 style={{ margin:0, fontSize:17 }}>Supplements</h2>
                  <button onClick={openNew} style={btnStyle(COLORS.teal)}>+ Add Supplement</button>
                </div>
                {supplements.length===0 ? <EmptyState onAdd={openNew} /> : (
                  <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
                    {supplements.map(s => {
                      const { unitCount, amountVal } = resolvePhase(s, s.currentPhase);
                      const ul = unitLabel(s);
                      return (
                        <div key={s.id} style={{ background:"#fff", border:`1px solid #e0d8d0`, borderRadius:10, padding:"12px 16px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                          <div>
                            <div style={{ fontWeight:"bold", fontSize:15 }}>{s.name}</div>
                            <div style={{ fontSize:12, color:COLORS.muted, marginTop:2 }}>
                              {unitLabel(s)} · phase: <span style={{ color:PHASE_COLORS[s.currentPhase] }}>{s.currentPhase}</span>
                              {unitCount ? ` · ${unitCount} ${ul}${unitCount!==1?"s":""}` : ""}
                              {amountVal ? ` · ${amountVal.toFixed(1)}${s.servingAmountUnit}/day` : ""}
                            </div>
                          </div>
                          <div style={{ display:"flex", gap:8 }}>
                            <button onClick={() => openEdit(s)} style={btnStyle(COLORS.darkMid,true)}>Edit</button>
                            <button onClick={() => setConfirmDelete(s.id)} style={btnStyle(COLORS.coral,true)}>Delete</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ── BATCH SETTINGS ── */}
        {tab==="batch" && (
          <BatchSettings batchProteinLbs={batchProteinLbs} onBatchChange={handleBatchChange} batch={batch}
            onExport={exportData} onImport={importData} importError={importError}
            exportText={exportText} onClearExport={() => setExportText(null)}
            onCopy={copyExportText} copyConfirm={copyConfirm} />
        )}
      </div>

      {confirmDelete && (
        <div style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", display:"flex", alignItems:"center", justifyContent:"center", zIndex:100 }}>
          <div style={{ background:"#fff", borderRadius:12, padding:28, maxWidth:340, textAlign:"center" }}>
            <div style={{ fontSize:16, marginBottom:12 }}>Delete <strong>{supplements.find(s=>s.id===confirmDelete)?.name}</strong>?</div>
            <div style={{ fontSize:13, color:COLORS.muted, marginBottom:20 }}>This can't be undone.</div>
            <div style={{ display:"flex", gap:10, justifyContent:"center" }}>
              <button onClick={() => setConfirmDelete(null)} style={btnStyle(COLORS.muted,true)}>Cancel</button>
              <button onClick={() => deleteSupp(confirmDelete)} style={btnStyle(COLORS.coral)}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── SupplementForm ─────────────────────────────────────────────────────────
function SupplementForm({ form, setForm, onSave, onCancel, isNew }) {
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setPhaseField = (phase, field, val) =>
    setForm(f => ({ ...f, phases: { ...f.phases, [phase]: { ...f.phases[phase], [field]: val } } }));

  const mpu = mgPerUnit(form);
  const ul  = unitLabel(form);

  // Add / remove active ingredient rows
  function addIngredient() {
    set("activeIngredients", [...(form.activeIngredients||[]), { id: uid(), name:"", amount:"", unit:"mg" }]);
  }
  function updateIngredient(id, field, val) {
    set("activeIngredients", form.activeIngredients.map(i => i.id===id ? { ...i, [field]:val } : i));
  }
  function removeIngredient(id) {
    set("activeIngredients", form.activeIngredients.filter(i => i.id!==id));
  }

  return (
    <div style={{ background:"#fff", borderRadius:12, padding:24, border:`1px solid #e0d8d0` }}>
      <h3 style={{ margin:"0 0 20px", color:COLORS.teal }}>{isNew?"Add Supplement":"Edit Supplement"}</h3>

      {/* ── Step 1: Name + unit type + single/compound ── */}
      <SectionLabel>Step 1 — Identity</SectionLabel>

      <label style={labelStyle}>Supplement name</label>
      <input value={form.name} onChange={e => set("name", e.target.value)}
        placeholder="e.g. Women's Precious, Creatine" style={inputStyle} />

      <label style={labelStyle}>Physical unit</label>
      <select value={form.unitType} onChange={e => set("unitType", e.target.value)} style={inputStyle}>
        {UNIT_TYPES.map(u => <option key={u}>{u}</option>)}
      </select>
      {form.unitType==="Other" && (
        <input value={form.unitTypeOther} onChange={e => set("unitTypeOther", e.target.value)}
          placeholder="Describe the unit (e.g. softgel, lozenge)" style={{ ...inputStyle, marginTop:-8 }} />
      )}

      <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:16, padding:"10px 14px", background:COLORS.cream, borderRadius:8 }}>
        <span style={{ fontSize:13, color:COLORS.darkMid }}>Type:</span>
        {["single","compound"].map(mode => (
          <button key={mode} onClick={() => set("isCompound", mode==="compound")}
            style={{ padding:"4px 14px", borderRadius:20, border:`1.5px solid ${COLORS.teal}`,
              background: (mode==="compound")===(form.isCompound) ? COLORS.teal : "transparent",
              color: (mode==="compound")===(form.isCompound) ? "#fff" : COLORS.teal,
              fontSize:12, cursor:"pointer", fontFamily:"inherit", fontWeight:"bold" }}>
            {mode==="single" ? "Single ingredient" : "Multi-ingredient compound"}
          </button>
        ))}
      </div>

      {/* ── Step 2: Label info ── */}
      <SectionLabel>Step 2 — Copy from label</SectionLabel>

      {!form.isCompound ? (
        // Single ingredient
        <div>
          <div style={{ fontSize:12, color:COLORS.muted, marginBottom:10 }}>
            Enter exactly what the label says for serving size.
          </div>
          <div style={{ display:"flex", gap:10, alignItems:"flex-end" }}>
            <div style={{ flex:1 }}>
              <label style={labelStyle}>Serving size</label>
              <input value={form.servingUnits} onChange={e => set("servingUnits", e.target.value)}
                type="number" placeholder="e.g. 2" style={inputStyle} />
            </div>
            <div style={{ paddingBottom:12, fontSize:13, color:COLORS.muted }}>{ul}{parseFloat(form.servingUnits)!==1?"s":""}</div>
            <div style={{ fontSize:18, color:COLORS.muted, paddingBottom:12 }}>=</div>
            <div style={{ flex:2 }}>
              <label style={labelStyle}>Total amount</label>
              <input value={form.servingAmount} onChange={e => set("servingAmount", e.target.value)}
                type="number" placeholder="e.g. 1400" style={inputStyle} />
            </div>
            <div style={{ flex:1 }}>
              <label style={labelStyle}>Unit</label>
              <select value={form.servingAmountUnit} onChange={e => set("servingAmountUnit", e.target.value)} style={inputStyle}>
                {AMOUNT_UNITS.map(u => <option key={u}>{u}</option>)}
              </select>
            </div>
          </div>
          {mpu !== null && (
            <div style={{ marginTop:-6, marginBottom:14, padding:"8px 12px", background:"#f0f8f7", borderRadius:8, fontSize:13, color:COLORS.teal, fontWeight:"bold" }}>
              ✓ {mpu % 1 === 0 ? mpu.toFixed(0) : mpu.toFixed(2)} {form.servingAmountUnit} per {ul.toLowerCase()}
            </div>
          )}
        </div>
      ) : (
        // Multi-ingredient compound
        <div>
          <div style={{ fontSize:12, color:COLORS.muted, marginBottom:10 }}>
            Enter the serving size and list the active ingredients from the label.
          </div>
          <div style={{ display:"flex", gap:10 }}>
            <div style={{ flex:1 }}>
              <label style={labelStyle}>Serving size</label>
              <input value={form.servingUnits} onChange={e => set("servingUnits", e.target.value)}
                type="number" placeholder="e.g. 1" style={inputStyle} />
            </div>
            <div style={{ flex:1 }}>
              <label style={labelStyle}>Weight per serving (optional)</label>
              <div style={{ display:"flex", gap:6 }}>
                <input value={form.servingWeight} onChange={e => set("servingWeight", e.target.value)}
                  type="number" placeholder="e.g. 2.5" style={{ ...inputStyle, flex:2 }} />
                <select value={form.servingWeightUnit} onChange={e => set("servingWeightUnit", e.target.value)} style={{ ...inputStyle, flex:1 }}>
                  {["g","mg","oz"].map(u => <option key={u}>{u}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* Active ingredients */}
          <label style={labelStyle}>Active ingredients</label>
          <div style={{ fontSize:12, color:COLORS.muted, marginBottom:8 }}>Copy each ingredient from the label.</div>
          {(form.activeIngredients||[]).map((ing, i) => (
            <div key={ing.id} style={{ display:"flex", gap:8, alignItems:"center", marginBottom:8 }}>
              <div style={{ width:20, fontSize:11, color:COLORS.muted, textAlign:"right" }}>{i+1}.</div>
              <input value={ing.name} onChange={e => updateIngredient(ing.id,"name",e.target.value)}
                placeholder="e.g. Taurine" style={{ ...inputStyle, margin:0, flex:3 }} />
              <input value={ing.amount} onChange={e => updateIngredient(ing.id,"amount",e.target.value)}
                type="number" placeholder="e.g. 140" style={{ ...inputStyle, margin:0, flex:2 }} />
              <select value={ing.unit} onChange={e => updateIngredient(ing.id,"unit",e.target.value)}
                style={{ ...inputStyle, margin:0, flex:1 }}>
                {AMOUNT_UNITS.map(u => <option key={u}>{u}</option>)}
              </select>
              <button onClick={() => removeIngredient(ing.id)}
                style={{ background:"none", border:"none", color:COLORS.coral, fontSize:16, cursor:"pointer", padding:"0 4px" }}>✕</button>
            </div>
          ))}
          <button onClick={addIngredient}
            style={{ fontSize:12, color:COLORS.teal, background:"none", border:`1px dashed ${COLORS.teal}`,
              borderRadius:6, padding:"6px 14px", cursor:"pointer", fontFamily:"inherit", marginBottom:12 }}>
            + Add ingredient
          </button>
        </div>
      )}

      {/* ── Step 3: Mochi's dose per phase ── */}
      <SectionLabel>Step 3 — Mochi's dose per phase</SectionLabel>
      <div style={{ fontSize:12, color:COLORS.muted, marginBottom:10 }}>
        Enter each dose as a <strong>{ul.toLowerCase()} count</strong>, or tap "enter as {form.servingAmountUnit||"amount"}" to type in {form.servingAmountUnit||"amount"} instead.
      </div>

      {PHASES.map(phase => {
        const p = form.phases[phase];
        const inUnits = p.inputMode === "units";
        const otherVal = inUnits
          ? (mpu && p.unitCount ? (parseFloat(p.unitCount) * mpu).toFixed(2) : null)
          : (mpu && p.amountVal ? (parseFloat(p.amountVal) / mpu).toFixed(2) : null);

        return (
          <div key={phase} style={{ marginBottom:14, padding:"12px 14px", borderRadius:10,
            border:`1.5px solid ${PHASE_COLORS[phase]}22`, background:`${PHASE_COLORS[phase]}08` }}>
            <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:8 }}>
              <span style={{ fontSize:13, color:PHASE_COLORS[phase], fontWeight:"bold", textTransform:"capitalize" }}>{phase}</span>
              <button onClick={() => set("currentPhase", phase)}
                style={{ fontSize:11, padding:"2px 10px", borderRadius:20,
                  border:`1.5px solid ${PHASE_COLORS[phase]}`,
                  background:form.currentPhase===phase ? PHASE_COLORS[phase] : "transparent",
                  color:form.currentPhase===phase ? "#fff" : PHASE_COLORS[phase],
                  cursor:"pointer", fontFamily:"inherit" }}>
                {form.currentPhase===phase ? "✓ active" : "set active"}
              </button>
            </div>

            <div style={{ display:"flex", gap:8, alignItems:"center" }}>
              {inUnits ? (
                <>
                  <input value={p.unitCount} onChange={e => setPhaseField(phase,"unitCount",e.target.value)}
                    type="number" placeholder={`# of ${ul.toLowerCase()}s`}
                    style={{ ...inputStyle, margin:0, flex:2 }} />
                  <span style={{ fontSize:12, color:COLORS.muted, whiteSpace:"nowrap" }}>{ul}{parseFloat(p.unitCount)!==1?"s":""}/day</span>
                </>
              ) : (
                <>
                  <input value={p.amountVal} onChange={e => setPhaseField(phase,"amountVal",e.target.value)}
                    type="number" placeholder={`amount in ${form.servingAmountUnit||"mg"}`}
                    style={{ ...inputStyle, margin:0, flex:2 }} />
                  <span style={{ fontSize:12, color:COLORS.muted, whiteSpace:"nowrap" }}>{form.servingAmountUnit||"mg"}/day</span>
                </>
              )}
              {!form.isCompound && (
                <button onClick={() => {
                    const newMode = inUnits ? "amount" : "units";
                    setForm(f => ({ ...f, phases: Object.fromEntries(
                      PHASES.map(ph => [ph, { ...f.phases[ph], inputMode: newMode }])
                    )}));
                  }}
                  style={{ fontSize:11, color:COLORS.muted, background:"none", border:`1px solid #ddd`,
                    borderRadius:6, padding:"4px 8px", cursor:"pointer", fontFamily:"inherit", whiteSpace:"nowrap" }}>
                  {inUnits ? `enter as ${form.servingAmountUnit||"mg"}` : `enter as ${ul.toLowerCase()}s`}
                </button>
              )}
            </div>

            {otherVal && !form.isCompound && (
              <div style={{ marginTop:6, fontSize:12, color:COLORS.teal, fontStyle:"italic" }}>
                = {otherVal} {inUnits ? form.servingAmountUnit : `${ul.toLowerCase()}${parseFloat(otherVal)!==1?"s":""}`}
              </div>
            )}
          </div>
        );
      })}

      {/* ── Step 4: Notes ── */}
      <SectionLabel>Step 4 — Notes (optional)</SectionLabel>
      <textarea value={form.notes} onChange={e => set("notes", e.target.value)}
        placeholder="e.g. give with food, split dose AM/PM, refrigerate after opening…"
        rows={2} style={{ ...inputStyle, resize:"vertical" }} />

      <div style={{ display:"flex", gap:10, marginTop:8 }}>
        <button onClick={onSave} disabled={!form.name.trim()} style={btnStyle(COLORS.teal)}>
          {isNew ? "Add Supplement" : "Save Changes"}
        </button>
        <button onClick={onCancel} style={btnStyle(COLORS.muted,true)}>Cancel</button>
      </div>
    </div>
  );
}

function SectionLabel({ children }) {
  return (
    <div style={{ fontSize:10, letterSpacing:1.5, textTransform:"uppercase", color:COLORS.muted,
      borderBottom:`1px solid #e8e0d8`, paddingBottom:4, marginBottom:12, marginTop:8 }}>
      {children}
    </div>
  );
}

// ── DashCard ───────────────────────────────────────────────────────────────
function DashCard({ supp, batchDays, onEdit, onPhaseChange }) {
  const batchUnitCount = calcBatchUnits(supp, batchDays);
  const { unitCount: dailyUC, amountVal } = resolvePhase(supp, supp.currentPhase);
  const rounded = roundDisplay(batchUnitCount);
  const exact   = batchUnitCount !== null ? batchUnitCount.toFixed(3) : null;
  const ul = unitLabel(supp);

  return (
    <div style={{ background:"#fff", borderRadius:10, border:`1px solid #e0d8d0`, overflow:"hidden" }}>
      <div style={{ display:"flex", alignItems:"stretch" }}>
        <div style={{ width:5, background:PHASE_COLORS[supp.currentPhase], flexShrink:0 }} />
        <div style={{ flex:1, padding:"12px 14px" }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start" }}>
            <div>
              <div style={{ fontWeight:"bold", fontSize:15 }}>{supp.name}</div>
              <div style={{ fontSize:12, color:COLORS.muted, marginTop:2 }}>
                {dailyUC ? `${dailyUC} ${ul}${dailyUC!==1?"s":""}/day` : "—"}
                {amountVal && !supp.isCompound ? ` · ${amountVal.toFixed(1)}${supp.servingAmountUnit}/day` : ""}
              </div>
              {supp.notes ? <div style={{ fontSize:11, color:COLORS.teal, fontStyle:"italic", marginTop:3 }}>{supp.notes}</div> : null}
            </div>
            <div style={{ textAlign:"right", paddingLeft:12 }}>
              <div style={{ fontSize:22, fontWeight:"bold", color:COLORS.teal }}>{rounded}</div>
              <div style={{ fontSize:11, color:COLORS.muted }}>{ul.toLowerCase()}s/batch</div>
              {exact && rounded !== exact.replace(/\.?0+$/, "") && (
                <div style={{ fontSize:10, color:COLORS.muted }}>{exact} exact</div>
              )}
            </div>
          </div>
          {/* Active ingredients — scaled to daily unit count */}
          {supp.isCompound && supp.activeIngredients?.length > 0 && (() => {
            const perUnitMultiplier = parseFloat(supp.servingUnits) || 1;
            return (
              <div style={{ marginTop:6, padding:"6px 10px", background:COLORS.cream, borderRadius:6 }}>
                {supp.activeIngredients.map(i => {
                  const perUnitAmt = parseFloat(i.amount) / perUnitMultiplier;
                  const dailyAmt = dailyUC ? (perUnitAmt * dailyUC) : null;
                  return (
                    <div key={i.id} style={{ display:"flex", justifyContent:"space-between", fontSize:11, padding:"2px 0", borderBottom:`1px solid #e8e0d8` }}>
                      <span style={{ color:COLORS.darkMid }}>{i.name}</span>
                      <span style={{ color:COLORS.teal, fontWeight:"bold" }}>
                        {dailyAmt !== null ? `${dailyAmt % 1 === 0 ? dailyAmt.toFixed(0) : dailyAmt.toFixed(1)}${i.unit}/day` : `${i.amount}${i.unit}/serving`}
                      </span>
                    </div>
                  );
                })}
                {dailyUC && <div style={{ fontSize:10, color:COLORS.muted, marginTop:3, textAlign:"right" }}>based on {dailyUC} {ul.toLowerCase()}{dailyUC!==1?"s":""}/day</div>}
              </div>
            );
          })()}
          <div style={{ display:"flex", gap:6, marginTop:10, flexWrap:"wrap" }}>
            {PHASES.map(p => {
              const { unitCount: uc } = resolvePhase(supp, p);
              return (
                <button key={p} onClick={() => onPhaseChange(p)}
                  style={{ padding:"3px 10px", borderRadius:20, border:`1.5px solid ${PHASE_COLORS[p]}`,
                    background:supp.currentPhase===p ? PHASE_COLORS[p] : "transparent",
                    color:supp.currentPhase===p ? "#fff" : PHASE_COLORS[p],
                    fontSize:11, cursor:"pointer", fontFamily:"inherit", letterSpacing:0.3,
                    opacity: uc ? 1 : 0.4 }}>
                  {p}
                </button>
              );
            })}
            <button onClick={onEdit} style={{ marginLeft:"auto", fontSize:11, color:COLORS.muted, background:"none", border:"none", cursor:"pointer" }}>✎ edit</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── PrepChecklist ──────────────────────────────────────────────────────────
function PrepChecklist({ supplements, batch, batchDays }) {
  if (!supplements.length) return null;
  return (
    <div style={{ marginTop:20, padding:"14px 18px", background:COLORS.cream, borderRadius:10, border:`1px solid #ddd6ce` }}>
      <div style={{ fontSize:12, color:COLORS.muted, marginBottom:10, letterSpacing:0.5, textTransform:"uppercase" }}>Batch prep checklist</div>
      {batch && (
        <div style={{ marginBottom:12, padding:"8px 12px", background:"#fff", borderRadius:8, border:`1px solid #e0d8d0` }}>
          <div style={{ fontSize:11, color:COLORS.muted, marginBottom:6, letterSpacing:0.4, textTransform:"uppercase" }}>Ingredients to prep</div>
          <IngredientRow label="🥩 Protein" value={fmtOz(batch.proteinOz)} color={COLORS.burgundy} />
          <IngredientRow label="🫀 Organs" value={fmtOz(batch.organsOz)} color={COLORS.orange} />
          <IngredientRow label="🥦 Veggies/mushrooms" value={fmtOz(batch.veggiesOz)} color={COLORS.teal} />
        </div>
      )}
      {supplements.filter(s => { const c = calcBatchUnits(s, batchDays); return c !== null && c > 0; }).map(s => {
        const buc = calcBatchUnits(s, batchDays);
        const rounded = roundDisplay(buc);
        const exact = buc !== null ? buc.toFixed(2) : null;
        const ul = unitLabel(s);
        return (
          <div key={s.id} style={{ display:"flex", justifyContent:"space-between", padding:"6px 0", borderBottom:`1px solid #e8e0d8`, fontSize:14 }}>
            <span>☐ &nbsp;{s.name}</span>
            <span style={{ color:COLORS.teal, fontWeight:"bold" }}>
              {rounded} {ul}{parseFloat(rounded)!==1?"s":""}
              {exact && exact!==rounded ? <span style={{ color:COLORS.muted, fontSize:11, marginLeft:6 }}>({exact} exact)</span> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── BatchSummaryBar ────────────────────────────────────────────────────────
function BatchSummaryBar({ batch, batchProteinLbs }) {
  return (
    <div style={{ background:COLORS.dark, color:"#fff", borderRadius:10, padding:"14px 18px", marginBottom:20 }}>
      <div style={{ display:"flex", gap:20, flexWrap:"wrap", alignItems:"stretch", marginBottom:batch?12:0 }}>
        <StatBlock label="Protein on hand" value={fmtLbsInput(batchProteinLbs)||"—"} color={COLORS.teal} />
        <Divider />
        <StatBlock label="Batch duration" value={batch?batchDurationLabel(batch):"—"} color={COLORS.blush}
          small={batch&&batchDurationLabel(batch).length>12} />
        <Divider />
        <StatBlock label="Complete meals" value={batch?batch.fullMeals:"—"} color={COLORS.orange} />
        <div style={{ marginLeft:"auto", fontSize:11, color:COLORS.muted, fontStyle:"italic", alignSelf:"center" }}>edit in Batch Settings →</div>
      </div>
      {batch && (
        <div style={{ borderTop:`1px solid ${COLORS.darkMid}`, paddingTop:10, display:"flex", gap:10, flexWrap:"wrap" }}>
          <IngredientPill emoji="🥩" label="Protein" value={fmtOz(batch.proteinOz)} />
          <IngredientPill emoji="🫀" label="Organs" value={fmtOz(batch.organsOz)} />
          <IngredientPill emoji="🥦" label="Veggies" value={fmtOz(batch.veggiesOz)} />
        </div>
      )}
    </div>
  );
}

function StatBlock({ label, value, color, small }) {
  return (
    <div>
      <div style={{ fontSize:10, color:COLORS.muted, letterSpacing:1, textTransform:"uppercase", marginBottom:2 }}>{label}</div>
      <div style={{ fontSize:small?14:18, color, fontWeight:"bold", lineHeight:1.2 }}>{value}</div>
    </div>
  );
}
function Divider() { return <div style={{ width:1, background:COLORS.darkMid, alignSelf:"stretch", minHeight:36 }} />; }
function IngredientPill({ emoji, label, value }) {
  return (
    <div style={{ display:"flex", alignItems:"center", gap:6, background:COLORS.darkMid, borderRadius:20, padding:"4px 12px", fontSize:12 }}>
      <span>{emoji}</span><span style={{ color:COLORS.muted }}>{label}</span>
      <span style={{ color:"#fff", fontWeight:"bold" }}>{value}</span>
    </div>
  );
}
function IngredientRow({ label, value, color }) {
  return (
    <div style={{ display:"flex", justifyContent:"space-between", padding:"4px 0", fontSize:13 }}>
      <span style={{ color:COLORS.darkMid }}>{label}</span>
      <span style={{ color, fontWeight:"bold" }}>{value}</span>
    </div>
  );
}

// ── ProteinInput — lbs + oz entry fields ──────────────────────────────────
function ProteinInput({ batchProteinLbs, onBatchChange }) {
  // Parse stored decimal lbs into lbs + oz for display in fields
  const decVal = parseFloat(batchProteinLbs) || 0;
  const storedLbs = Math.floor(decVal);
  const storedOz  = Math.round((decVal - storedLbs) * 16);

  const [lbsField, setLbsField] = useState(storedLbs > 0 ? String(storedLbs) : "");
  const [ozField,  setOzField]  = useState(storedOz  > 0 ? String(storedOz)  : "");

  function handleChange(newLbs, newOz) {
    const l = parseFloat(newLbs) || 0;
    const o = parseFloat(newOz)  || 0;
    const decimal = l + o / 16;
    if (decimal > 0) onBatchChange(decimal.toFixed(4));
  }

  const decimal = (parseFloat(lbsField)||0) + (parseFloat(ozField)||0) / 16;

  return (
    <div style={{ background:"#fff", borderRadius:12, padding:24, border:`1px solid #e0d8d0`, marginBottom:16 }}>
      <label style={labelStyle}>Protein weight on hand</label>
      <div style={{ fontSize:12, color:COLORS.muted, marginBottom:10 }}>
        Enter pounds and ounces as shown on your scale.
      </div>
      <div style={{ display:"flex", gap:10, alignItems:"flex-end" }}>
        <div style={{ flex:1 }}>
          <label style={{ ...labelStyle, fontSize:11 }}>Pounds</label>
          <input value={lbsField} onChange={e => { setLbsField(e.target.value); handleChange(e.target.value, ozField); }}
            type="number" min="0" step="1" placeholder="0" style={inputStyle} />
        </div>
        <div style={{ paddingBottom:12, fontSize:16, color:COLORS.muted }}>lb</div>
        <div style={{ flex:1 }}>
          <label style={{ ...labelStyle, fontSize:11 }}>Ounces</label>
          <input value={ozField} onChange={e => { setOzField(e.target.value); handleChange(lbsField, e.target.value); }}
            type="number" min="0" max="15" step="1" placeholder="0" style={inputStyle} />
        </div>
        <div style={{ paddingBottom:12, fontSize:16, color:COLORS.muted }}>oz</div>
      </div>
      {decimal > 0 && (
        <div style={{ fontSize:13, color:COLORS.teal, fontWeight:"bold", marginTop:-4, marginBottom:4 }}>
          = {decimal.toFixed(4)} lbs
        </div>
      )}
    </div>
  );
}

// ── BatchSettings ──────────────────────────────────────────────────────────
function BatchSettings({ batchProteinLbs, onBatchChange, batch, onExport, onImport, importError, exportText, onClearExport, onCopy, copyConfirm }) {
  return (
    <div>
      <h2 style={{ marginTop:0 }}>Batch Settings</h2>
      <ProteinInput batchProteinLbs={batchProteinLbs} onBatchChange={onBatchChange} />
      <div style={{ background:"#fff", borderRadius:12, padding:24, border:`1px solid #e0d8d0`, marginBottom:16 }}>
        <div style={{ fontSize:13, fontWeight:"bold", marginBottom:12, color:COLORS.darkMid }}>Meal ratios (fixed)</div>
        <RatioBar label="🥩 Protein" pct={70} color={COLORS.burgundy} />
        <RatioBar label="🥦 Veggies / mushrooms" pct={24} color={COLORS.teal} />
        <RatioBar label="🫀 Organs" pct={6} color={COLORS.orange} />
        <div style={{ fontSize:11, color:COLORS.muted, marginTop:8 }}>Based on {TOTAL_OZ_PER_DAY} oz total food/day · {MEALS_PER_DAY} meals/day</div>
      </div>
      {batch && (
        <div style={{ background:COLORS.cream, borderRadius:12, padding:20, border:`1px solid #ddd6ce`, marginBottom:16 }}>
          <div style={{ fontSize:13, fontWeight:"bold", marginBottom:14, color:COLORS.darkMid }}>This batch breakdown</div>
          <ResultRow label="Total food" value={fmtOz(batch.totalFoodOz)} />
          <ResultRow label="🥩 Protein" value={fmtOz(batch.proteinOz)} accent={COLORS.burgundy} />
          <ResultRow label="🫀 Organs" value={fmtOz(batch.organsOz)} accent={COLORS.orange} />
          <ResultRow label="🥦 Veggies/mushrooms" value={fmtOz(batch.veggiesOz)} accent={COLORS.teal} />
          <div style={{ borderTop:`1px solid #ddd`, margin:"12px 0" }} />
          <ResultRow label="Days of food" value={batch.batchDays.toFixed(2)} accent={COLORS.blush} bold />
          <ResultRow label="Full days" value={batch.fullDays} />
          <ResultRow label="Partial final day" value={partialDayLabel(batch)} />
          <ResultRow label="Complete meals" value={batch.fullMeals} bold />
        </div>
      )}
      <div style={{ background:"#fff", borderRadius:12, padding:24, border:`1px solid #e0d8d0` }}>
        <div style={{ fontSize:13, fontWeight:"bold", marginBottom:4, color:COLORS.darkMid }}>Backup & restore</div>
        <div style={{ fontSize:12, color:COLORS.muted, marginBottom:16 }}>
          Your data saves to the cloud automatically every time you make a change. Use the backup below as an extra copy you fully control — saved to your Notes app, email, or Files app.
        </div>
        <div style={{ display:"flex", gap:10, flexWrap:"wrap", marginBottom: exportText ? 16 : 0 }}>
          <button onClick={onExport} style={btnStyle(COLORS.teal)}>⬇ Export backup</button>
          <label style={{ ...btnStyle(COLORS.darkMid,true), display:"inline-block", cursor:"pointer" }}>
            ⬆ Import backup
            <input type="file" accept=".json" onChange={onImport} style={{ display:"none" }} />
          </label>
        </div>
        {exportText && (
          <div style={{ marginTop:12, padding:"14px 16px", background:"#f5f0eb", borderRadius:10, border:`1px solid #ddd6ce` }}>
            <div style={{ fontSize:12, color:COLORS.darkMid, marginBottom:10, fontWeight:"bold" }}>
              Automatic download wasn't available. Tap Copy to save your backup:
            </div>
            <div style={{ display:"flex", gap:10, alignItems:"center", marginBottom:10 }}>
              <button onClick={onCopy}
                style={{ ...btnStyle(copyConfirm ? COLORS.teal : COLORS.darkMid), fontSize:13 }}>
                {copyConfirm ? "✓ Copied!" : "📋 Copy backup text"}
              </button>
              <button onClick={onClearExport}
                style={{ fontSize:12, color:COLORS.muted, background:"none", border:"none", cursor:"pointer" }}>
                ✕ Dismiss
              </button>
            </div>
            <div style={{ fontSize:11, color:COLORS.muted }}>
              After copying, paste into Notes or email it to yourself. Save as a .json file to import later.
            </div>
          </div>
        )}
        {importError && <div style={{ marginTop:10, fontSize:12, color:COLORS.coral }}>{importError}</div>}
        <div style={{ marginTop:14, fontSize:11, color:COLORS.muted, borderTop:`1px solid #e8e0d8`, paddingTop:10 }}>
          <strong>To restore:</strong> tap Import backup and select your saved .json file. On iPhone, save the exported text as a .json file in your Files app first, or email it to yourself and open the attachment.
        </div>
      </div>
    </div>
  );
}

function RatioBar({ label, pct, color }) {
  return (
    <div style={{ marginBottom:8 }}>
      <div style={{ display:"flex", justifyContent:"space-between", fontSize:13, marginBottom:3 }}>
        <span>{label}</span><span style={{ color, fontWeight:"bold" }}>{pct}%</span>
      </div>
      <div style={{ background:"#e8e0d8", borderRadius:4, height:6 }}>
        <div style={{ background:color, width:`${pct}%`, height:"100%", borderRadius:4 }} />
      </div>
    </div>
  );
}
function ResultRow({ label, value, accent, bold }) {
  return (
    <div style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", fontSize:13, borderBottom:`1px solid #e8e0d8` }}>
      <span style={{ color:COLORS.darkMid }}>{label}</span>
      <span style={{ color:accent||COLORS.dark, fontWeight:bold?"bold":"normal" }}>{value}</span>
    </div>
  );
}
function EmptyState({ onAdd }) {
  return (
    <div style={{ textAlign:"center", padding:"48px 24px", color:COLORS.muted }}>
      <div style={{ fontSize:40, marginBottom:12 }}>🐾</div>
      <div style={{ fontSize:16, marginBottom:8, color:COLORS.darkMid }}>No supplements yet</div>
      <div style={{ fontSize:13, marginBottom:20 }}>Add Mochi's first supplement to get started.</div>
      <button onClick={onAdd} style={btnStyle(COLORS.teal)}>+ Add First Supplement</button>
    </div>
  );
}

const labelStyle = { display:"block", fontSize:12, color:"#666", marginBottom:4, letterSpacing:0.5, textTransform:"uppercase" };
const inputStyle = { display:"block", width:"100%", boxSizing:"border-box", border:"1.5px solid #ddd", borderRadius:7, padding:"9px 12px", fontSize:14, marginBottom:12, fontFamily:"inherit", outline:"none" };
function btnStyle(color, outline=false) {
  return { background:outline?"transparent":color, color:outline?color:"#fff", border:`2px solid ${color}`,
    borderRadius:8, padding:"8px 18px", cursor:"pointer", fontSize:13, fontFamily:"inherit", fontWeight:"bold", letterSpacing:0.3 };
}
