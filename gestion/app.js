/* Gestión de Inversiones — aplica el Reglamento de Inversiones v1.1 (asset allocation por clase y topes sobre la renta variable).
   Lee la Cartera del Tablero (cantidades cifradas, precios y ratios) y guarda sus propios datos
   cifrados con la misma contraseña en data/gestion/gestion.enc.json. */
(function () {
  "use strict";
  const REPO = "cisnerosale-maker/tablero-mercados";
  const BASE = window.GESTION_BASE || "../";
  const PRUEBA = !!window.GESTION_PRUEBA;   // copia de prueba: lee los datos reales, no guarda nada
  const F_G = "data/gestion/gestion.enc.json", F_C = "data/cartera/cartera.enc.json", F_T = "data/gestion/tickers.json";
  const LK = { key: "cartera.key", salt: "cartera.salt", gh: "cartera.gh", cborr: "cartera.borrador", gborr: PRUEBA ? "prueba.gestion.borrador" : "gestion.borrador", vista: "gestion.vista" };
  const BROKERS = ["IOL", "PPI", "IBKR"];
  const ACC = new Set(["Acción argentina", "Acción EEUU", "CEDEAR"]);
  const CATS = ["ÍNDICE", "CORE", "CERCA DE CORE", "CÍCLICAS", "RIESGO", "TURNAROUND", "ARGENTINA", "APUESTA"];
  const CARRIL = { "CORE": "Calidad", "CERCA DE CORE": "Calidad", "CÍCLICAS": "Oportunidad", "RIESGO": "Oportunidad", "TURNAROUND": "Oportunidad", "APUESTA": "Oportunidad", "ARGENTINA": "Calidad", "ÍNDICE": "—" };
  const MOTIVOS = ["Entrada nueva", "Ampliación bajo nivel de compra", "Segundo / tercer tramo", "Recorte por peso", "Toma de ganancia por valuación", "Tesis rota", "Estancamiento", "Rotación", "Renta fija por TIR objetivo o vencimiento", "Aviso de posición chica", "Liquidez / colocación", "Otro"];
  const TIPOS_COND = ["Calidad", "Crecimiento", "Cobertura", "Revaluación de múltiplo", "Dividendo / recompras", "Ciclo", "Turnaround", "Otro"];
  const MULT = [["p", "Precio (US$)"], ["l", "P/E LTM"], ["n", "P/E NTM"], ["e", "EV/EBITDA LTM"], ["b", "P/B (precio / libros)"]];
  // Medidas que se usan por defecto (además del precio): en financieras P/B en lugar de EV/EBITDA
  const MEDS_DEF = fin => fin ? ["l", "n", "b"] : ["l", "n", "e"];
  const COLORES = { verde: "Verde", amarilla: "Amarilla", roja: "Roja" };
  // Asset allocation (reglamento v1.1): grupos de categorías dentro de la renta variable
  const GRUPOS = [["ÍNDICE", "Índice (SPY)"], ["CORE", "CORE"], ["CERCA DE CORE", "CERCA DE CORE"], ["ARGENTINA", "ARGENTINA"], ["OTRAS", "Riesgo, apuesta, cíclicas y turnaround"]];
  const GRUPO = cat => ["ÍNDICE", "CORE", "CERCA DE CORE", "ARGENTINA"].includes(cat) ? cat : "OTRAS";
  const CLASES = [["rv", "Renta variable (acciones, CEDEARs, SPY)"], ["rf", "Renta fija (bonos, ON y FCI que no son liquidez)"], ["liq", "Liquidez (efectivo y FCI marcados como liquidez)"]];
  const AA_DEF = () => ({
    version: "1.1", topes_rv: false,
    clases: { rv: [70, 60, 80], rf: [25, 15, 35], liq: [5, 5, 15] },
    cat_obj: { "ÍNDICE": 15, "CORE": 39, "CERCA DE CORE": 25, "ARGENTINA": 16.5, "OTRAS": 4.5 }, cat_banda: 5,
    banda_rel: 25, banda_min: 1,
    rf: { soberanos: 60, on: 40, emisor_on: 10 },
    sector_rv: 30, temas_rv: 35, china_rv: 20,
    plan_fecha: "2027-12-31", plan_base: null
  });
  const LISTAS = {
    idea: { nombre: "Ideas de inversión", corto: "Ideas de inversión", ayuda: "Acciones que estás analizando para entrar, ampliar, reducir, salir o dejar de seguir.",
      campos: [["tipo", "Tipo de idea", "tipo"], ["titulo", "En qué consiste la idea", "txt"], ["detalle", "Qué estoy analizando", "area"], ["seguir", "Qué tengo que seguir", "area"], ["aviso", "Avisarme el", "fecha"]] },
    seguimiento: { nombre: "Ideas de seguimiento", corto: "Seguimiento a futuro", ayuda: "Acciones que en algún momento querés analizar, para ver cómo evolucionan.",
      campos: [["titulo", "Idea", "txt"], ["causa", "Por qué la quiero analizar", "area"], ["detalle", "Mi análisis / qué puede pasar", "area"], ["aviso", "Revisar el", "fecha"]] },
    espera: { nombre: "Lista de espera", corto: "Lista de espera", ayuda: "Acciones ya evaluadas en las que querés entrar, pero por algo todavía no invertís.",
      campos: [["titulo", "Por qué quiero entrar", "area"], ["condicion", "Por qué no entro todavía / qué tiene que pasar", "area"], ["precio_entrada", "Precio al que entraría (US$, opcional)", "num"], ["aviso", "Revisar el", "fecha"]] }
  };
  const TIPOS_IDEA = ["Entrar", "Ampliar", "Reducir", "Salir", "Dejar de seguir", "Otra"];
  const ESTADOS_IDEA = ["Abierta", "Concretada", "Descartada"];
  const PASOS = {
    Semanal: ["Correr la lista SEGUIMIENTO NIVELES de TIKR (o mirar la pantalla Inicio).", "Revisar señales de ampliación (precio o múltiplo debajo del nivel de compra).", "Revisar señales de venta por valuación (objetivo base u optimista).", "Regla: una venta que salta solo por un múltiplo se confirma en TIKR antes de ejecutarse.", "Mirar las fechas de balance próximas y las noticias importantes.", "Si no hay señales, no se opera."],
    Mensual: ["Actualizar cantidades en la Cartera y conciliar con los movimientos.", "Comparar cada peso con su tope de compra y de recorte; ejecutar recortes.", "Controlar los topes globales y la liquidez mínima.", "Revisar avisos de posición chica y excepciones próximas a vencer.", "Guardar los indicadores de cumplimiento (se guardan al marcar este control como hecho).", "Renovar cauciones y colocaciones de liquidez."],
    Trimestral: ["Comparar los resultados con las condiciones de la tesis.", "Revisar el guidance y cómo viene cumpliendo la gerencia.", "Actualizar el Valuador: valor intrínseco, escenarios y TIR base.", "Actualizar objetivos vigentes de venta y nivel de compra.", "Registrar la revisión en la ficha con el color de la tesis.", "Ver si corresponde un cambio de categoría."],
    Anual: ["Calcular el rendimiento del año en USD y compararlo con 15% y con SPY.", "Revisar posiciones estancadas (6 trimestres sin avance).", "Revisar categorías, excepciones vencidas y cantidad de posiciones.", "Analizar qué motivos de compra y venta dieron mejor resultado.", "Decidir cambios al reglamento y subir la versión."],
    "Transición": ["Abrir cada posición con aviso «Sin tesis».", "Escribir la tesis de mantenimiento con el precio de hoy.", "Empezar por las posiciones más grandes."],
    "Excepción": ["Ver si el límite sigue excedido.", "Decidir: mantener con nueva fecha, reducir o vender."],
    "Idea": ["Abrir la idea en la sección Ideas.", "Anotar qué pasó y decidir: seguir, cambiar de lista, concretar o descartar.", "Si sigue abierta, poner una nueva fecha de aviso."]
  };

  const $ = id => document.getElementById(id);
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ok = x => x != null && isFinite(x);
  const fmt = (n, d = 2) => !ok(n) ? "—" : Number(n).toLocaleString("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pc = (x, d = 1) => !ok(x) ? "—" : fmt(x * 100, d) + "%";
  const pcs = (x, d = 1) => !ok(x) ? "—" : (x > 0 ? "+" : "") + fmt(x * 100, d) + "%";
  const pcc = (x, d = 1) => !ok(x) ? '<span class="muted">—</span>' : `<span class="${x > 0.00005 ? "up" : x < -0.00005 ? "down" : ""}">${pcs(x, d)}</span>`;
  const usd = (n, d = 0) => !ok(n) ? "—" : "US$ " + fmt(n, d);
  const mx = x => !ok(x) || x <= 0 ? '<span class="muted">—</span>' : fmt(x, 1) + "x";
  const dmy = s => s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—";
  const qf = q => !q ? "0" : fmt(q, Math.abs(q % 1) > 1e-9 ? 4 : 0);
  const num = v => { if (v == null) return null; const s = String(v).trim().replace(/\s/g, ""); if (!s) return null; const t = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s; const n = Number(t); return isFinite(n) ? n : null; };
  const vin = v => v == null || !isFinite(v) ? "" : String(Math.round(v * 10000) / 10000).replace(".", ",");
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  function hoy() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function addD(s, n) { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); }
  function dias(a, b) { return Math.round((new Date(b + "T12:00:00") - new Date(a + "T12:00:00")) / 864e5); }
  const posKey = a => ((a.indice ? "SPY" : a.fund) || a.ticker).replace(/-/g, ".");

  // ------------------------------------------------------------------ cifrado (igual que la Cartera)
  const b64 = buf => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const utf8b64 = s => b64(new TextEncoder().encode(s));
  async function derivar(pw, salt, iter) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  }
  async function descifrar(file, key) {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(file.iv) }, key, unb64(file.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  async function cifrar(obj, key, saltB64, iter) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
    return { v: 1, alg: "AES-GCM", kdf: "PBKDF2-SHA256", iter, salt: saltB64, iv: b64(iv), ct: b64(ct), actualizado: obj.actualizado };
  }
  async function guardarClave(key, salt) { const raw = await crypto.subtle.exportKey("raw", key); ls.set(LK.key, b64(raw)); ls.set(LK.salt, salt); }
  async function claveGuardada(salt) {
    const k = ls.get(LK.key), s = ls.get(LK.salt);
    if (!k || s !== salt) return null;
    try { return await crypto.subtle.importKey("raw", unb64(k), { name: "AES-GCM" }, true, ["encrypt", "decrypt"]); } catch (e) { return null; }
  }

  // ------------------------------------------------------------------ estado
  let CFG, D, M, CENC, GENC, TK, KEY = null, GKEY_ALT = null, U = null, G = null, dirty = false, lockModo = "c";
  const getJ = async (f, opt) => { const r = await fetch(BASE + f + "?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) { if (opt) return null; throw new Error(f + ": HTTP " + r.status); } return r.json(); };
  const banner = (html, okb) => { const b = $("banner"); b.hidden = !html; b.className = "banner" + (okb ? " ok" : ""); b.innerHTML = html || ""; };

  function gVacio() {
    return {
      v: 1, actualizado: new Date().toISOString(), inicio: hoy(),
      params: {
        topes: { "ÍNDICE": [20, 25], "CORE": [10, 12.5], "CERCA DE CORE": [7, 9], "CÍCLICAS": [5, 6.5], "RIESGO": [5, 6.5], "TURNAROUND": [5, 6.5], "ARGENTINA": [5, 6.5], "APUESTA": [3, 4] },
        topes_activo: { BABA: [7, 9] },
        globales: { sector: 25, energia_ar: 20, argentina: 40, argentina_meta: 35, soberanos: 20, emisor_ar: 8, china: 15, liquidez_min: 5, posiciones: 20, chica: 2 },
        umbrales: { margen_calidad: 0, margen_calidad_flex: -5, flex_puntos: 3, margen_oportunidad: 25, rel_base: 1.8, rel_opt: 2.5, un_tramo: 2.2, tir_exigida: 15 },
        salidas: { tir_escalon1: 4, tir_escalon2: 2, estancamiento_trim: 6, rotacion_puntos: 5, balance_aviso_dias: 14, revision_dias_post_balance: 3 },
        temas: [{ nombre: "Capex en IA", tickers: ["GOOGL", "AMZN", "META", "TSM"] }, { nombre: "Bancos argentinos", tickers: ["GGAL", "BMA"] }],
        liquidez_ids: ["FC:DEL.AHO.PLUS.A", "FC:FIMA.CPL.A", "FC:IOLDOLD"]
      },
      activos: {}, evaluaciones: [], tesis: {}, movimientos: [], excepciones: [], controles: {}, cumplimiento: []
    };
  }
  function normalizarG(g) {
    const v = gVacio();
    const x = Object.assign(v, g || {});
    x.params = Object.assign(v.params, (g || {}).params || {});
    ["topes", "topes_activo", "globales", "umbrales", "salidas"].forEach(k => { x.params[k] = Object.assign({}, gVacio().params[k], ((g || {}).params || {})[k] || {}); });
    const aa0 = ((g || {}).params || {}).aa || {}, aaD = AA_DEF();
    x.params.aa = Object.assign(aaD, aa0);
    ["clases", "cat_obj", "rf"].forEach(k => { x.params.aa[k] = Object.assign({}, aaD[k], aa0[k] || {}); });
    ["activos", "tesis", "controles"].forEach(k => { x[k] = x[k] || {}; });
    ["evaluaciones", "movimientos", "excepciones", "cumplimiento", "ideas"].forEach(k => { x[k] = x[k] || []; });
    return x;
  }
  function planDesdeTesis(k) {
    const t = G.tesis[k]; if (!t || !t.original || !t.vigente) return false;
    const A_ = G.activos[k] || (G.activos[k] = {});
    if (A_.salida) return false;
    const esc_ = (o, nombre) => { const e = { id: uid(), nombre, estado: "pendiente", pct: null }; MULT.forEach(([m]) => { e[m] = o && o[m] > 0 ? o[m] : null; }); return e; };
    const escs = [esc_(t.vigente.base, "Objetivo base"), esc_(t.vigente.opt, "Optimista")].filter(e => MULT.some(([m]) => e[m] > 0));
    if (!escs.length) return false;
    A_.salida = { escalones: escs, caida: { activa: false, p: null }, historial: [{ fecha: hoy(), texto: "Plan creado con los objetivos vigentes de la tesis (falta definir el % a vender de cada escalón)" }] };
    return true;
  }
  function migrarSalidas() { let c = false; Object.keys(G.tesis || {}).forEach(k => { if (planDesdeTesis(k)) c = true; }); return c; }
  function cambio(rerender = true) {
    dirty = true; G.actualizado = new Date().toISOString();
    if (!PRUEBA) ls.set(LK.gborr, JSON.stringify({ G, guardado: false }));
    $("barGuardar").hidden = false;
    $("barTxt").textContent = PRUEBA ? "Copia de prueba: los cambios no se guardan." : ls.get(LK.gh) ? "Hay cambios sin guardar." : "Hay cambios guardados solo en este aparato (falta la clave de GitHub en Ajustes).";
    if (rerender) render();
  }

  // ------------------------------------------------------------------ arranque
  async function iniciar() {
    try {
      [CFG, D] = await Promise.all([getJ("data/cartera/activos.json"), getJ("data/cartera/datos.json")]);
      [M, CENC, GENC, TK] = await Promise.all([getJ("data/gestion/mercado.json", 1), getJ(F_C, 1), getJ(F_G, 1), getJ(F_T, 1)]);
    } catch (e) { banner("No se pudieron leer los datos (" + esc(e.message) + "). Probá recargar en un rato."); return; }
    if (!CENC) { banner("No se encontró la cartera cifrada del Tablero."); return; }
    KEY = await claveGuardada(CENC.salt);
    if (KEY) { try { await abrir(); return; } catch (e) { if (e.message === "G") return; KEY = null; } }
    mostrarLock("c");
  }
  function mostrarLock(modo) {
    lockModo = modo;
    $("lockTxt").textContent = modo === "c" ? "Ingresá la misma contraseña de la Cartera del Tablero. Se pide una sola vez por aparato."
      : "Los datos de Gestión están cifrados con una contraseña anterior de la Cartera. Ingresá esa contraseña anterior una vez: al guardar se pasan a la contraseña actual.";
    $("lock").hidden = false; $("main").hidden = true; $("pw").focus();
  }
  async function abrir() {
    let u = await descifrar(CENC, KEY);
    try { const cb = JSON.parse(ls.get(LK.cborr) || "null"); if (cb && cb.U && (cb.U.actualizado || "") > (u.actualizado || "")) u = cb.U; } catch (e) {}
    U = Object.assign({ cant: {}, cat: {}, efectivo: {} }, u);
    let g = null;
    if (GENC) {
      const k = GKEY_ALT || (GENC.salt === CENC.salt ? KEY : null);
      if (!k) { mostrarLock("g"); throw new Error("G"); }
      try { g = await descifrar(GENC, k); } catch (e) { mostrarLock("g"); throw new Error("G"); }
      if (GKEY_ALT) dirty = true;
    }
    G = normalizarG(g);
    try {
      const gb = PRUEBA ? null : JSON.parse(ls.get(LK.gborr) || "null");
      if (gb && gb.G && (gb.G.actualizado || "") > (G.actualizado || "")) {
        G = normalizarG(gb.G);
        if (!gb.guardado) dirty = true;
      } else if (gb) ls.del(LK.gborr);
    } catch (e) {}
    $("lock").hidden = true; $("main").hidden = false; $("nav").hidden = false;
    const c1 = saldoInicio(), c2 = generarTrimestrales(), c3 = migrarSalidas(), c4 = migrarAA();
    if (c1 || c2 || c3 || c4 || dirty) cambio(false);
    if (c4) banner("Se aplicó el <b>reglamento v1.1</b>: topes por posición sobre la renta variable, asset allocation por clase y plan de reacomodamiento al " + dmy(G.params.aa.plan_fecha) + ". Mirá la pantalla <a href='#asignacion'>Asignación</a>." + (PRUEBA ? "" : " Tocá «Guardar cambios» para dejarlo registrado."), true);
    if (c1) banner("Se cargaron tus posiciones actuales como <b>Saldo inicio</b> (" + G.movimientos.length + " movimientos). Tocá «Guardar cambios» para dejarlas registradas.", true);
    window.addEventListener("hashchange", () => { banner(""); render(); window.scrollTo(0, 0); });
    render();
    precios();
  }
  $("lockForm").addEventListener("submit", async ev => {
    ev.preventDefault();
    $("lockMsg").textContent = "Abriendo…";
    try {
      if (lockModo === "c") {
        const key = await derivar($("pw").value, unb64(CENC.salt), CENC.iter);
        await descifrar(CENC, key);
        KEY = key;
        if ($("pwRec").checked) await guardarClave(key, CENC.salt);
      } else {
        const key = await derivar($("pw").value, unb64(GENC.salt), GENC.iter);
        await descifrar(GENC, key);
        GKEY_ALT = key;
      }
      $("pw").value = ""; $("lockMsg").textContent = "";
      await abrir();
    } catch (e) { if (e.message !== "G") $("lockMsg").textContent = "Contraseña incorrecta."; else $("lockMsg").textContent = ""; }
  });

  // ------------------------------------------------------------------ cálculos de cartera (mismo criterio que la Cartera)
  function fundDe(a) {
    if (!ACC.has(a.tipo)) return null;
    const key = a.indice ? "SPY" : a.fund;
    const F = Object.assign({}, D.fundamentos[key] || {});
    const C = (D.control || {})[key];
    F.avisos = (F.avisos || []).slice();
    if (C) {
      const usar = Array.isArray(C.usar) ? C.usar : (C.usar ? ["pe_ltm", "pe_ntm", "ev_ebitda"] : []);
      const ajuste = F.precio && C.precio ? F.precio / C.precio : 1;
      usar.filter(k => C[k] != null).forEach(k => { F[k] = C[k] * ajuste; });
    }
    if (a.financiera) F.ev_ebitda = null;
    return F;
  }
  function calc() {
    const mep = D.dolar.mep;
    const rows = [];
    for (const a of CFG.activos) {
      const qb = U.cant[a.id] || {};
      const q = BROKERS.reduce((s, b) => s + (+qb[b] || 0), 0);
      const p = D.precios[a.id] || {};
      const div = a.por100 ? 100 : 1;
      let vU = 0;
      if (p.precio) vU = a.moneda === "ARS" ? q * p.precio / div / mep : q * p.precio / div;
      rows.push({ a, qb, q, p, vU, tipo: a.tipo });
    }
    for (const b of BROKERS) for (const m of ["ARS", "USD"]) {
      const amt = +((U.efectivo || {})[b] || {})[m] || 0;
      rows.push({ a: { id: "EF:" + b + m, ticker: "Efectivo " + b + " " + m, tipo: "Efectivo", pais: "—", emisor: "" }, q: amt, qb: {}, p: {}, vU: m === "ARS" ? amt / mep : amt, tipo: "Efectivo" });
    }
    const total = rows.reduce((s, r) => s + r.vU, 0);
    rows.forEach(r => { r.w = total ? r.vU / total : 0; });
    const pos = {};
    rows.filter(r => ACC.has(r.tipo)).forEach(r => {
      const k = posKey(r.a);
      const P = pos[k] || (pos[k] = { key: k, rows: [], vU: 0, w: 0, q: 0 });
      P.rows.push(r); P.vU += r.vU; P.w += r.w; P.q += r.q;
    });
    Object.values(pos).forEach(P => {
      const a0 = (P.rows.find(r => r.tipo === "CEDEAR") || P.rows.find(r => r.tipo === "Acción EEUU") || P.rows[0]).a;
      P.a0 = a0; P.nombre = a0.empresa || a0.nombre; P.sector = a0.sector; P.pais = a0.pais;
      P.energia = P.rows.some(r => r.a.energia_ar); P.financiera = !!a0.financiera; P.emisor = a0.emisor;
      P.cat = ((G.activos[P.key] || {}).categoria) || (U.cat || {})[P.nombre] || a0.categoria;
      P.F = fundDe(a0); P.held = P.vU > 0.5;
      const loc = P.rows.find(r => r.tipo === "Acción argentina");
      P.local = loc && loc.a.ticker !== P.key ? loc.a.ticker : null;
    });
    const rvU = Object.values(pos).filter(P => P.held).reduce((s, P) => s + P.vU, 0);
    Object.values(pos).forEach(P => { P.wr = rvU ? P.vU / rvU : 0; });
    const esLiq = r => r.tipo === "Efectivo" || ((G && G.params.liquidez_ids) || []).includes(r.a.id);
    rows.forEach(r => { r.clase = ACC.has(r.tipo) ? "rv" : esLiq(r) ? "liq" : "rf"; });
    const clU = { rv: 0, rf: 0, liq: 0 }; rows.forEach(r => { clU[r.clase] += r.vU; });
    return { rows, pos, total, mep, rvU, clU };
  }
  let _C = null;
  const C = () => _C || (_C = calc());

  function datos(k) {
    const P = C().pos[k];
    const m = (M && M.tickers && M.tickers[k]) || {};
    const F = P ? P.F : null;
    const fusd = F && F.precio && F.moneda_cot !== "ARS";
    const precio = fusd ? F.precio : (m.precio != null ? m.precio : (F && F.precio ? F.precio : null));
    let dist = m.dist_ma200;
    if (precio && m.ma200) dist = (precio / m.ma200 - 1) * 100;
    let pb = (F && F.prox_balance) || m.prox_balance || null;
    if (!pb && G.activos[k] && G.activos[k].balance) pb = G.activos[k].balance;
    return {
      precio, moneda: fusd || m.precio != null ? "USD" : (F && F.moneda_cot) || "USD",
      var_dia: m.var_dia != null ? m.var_dia / 100 : (P && P.rows[0].p.var_dia != null ? P.rows[0].p.var_dia / 100 : null),
      fecha: m.fecha || (F && F.fecha), ma200: m.ma200, dist: ok(dist) ? dist / 100 : null, max52: m.max52, min52: m.min52,
      l: F ? F.pe_ltm : m.pe_ltm, n: F ? F.pe_ntm : m.pe_ntm, e: F ? F.ev_ebitda : m.ev_ebitda, b: F ? F.pvl : m.pvl, p: precio, meds: medsDe(k),
      prox_balance: pb, fuente: F ? "Cartera del Tablero (Yahoo con control TIKR)" : (m.precio != null ? "Yahoo (lista de seguimiento)" : "sin datos todavía"),
      avisosF: F ? F.avisos : []
    };
  }
  function medsSel(k) {
    const A = G.activos[k] || {}, P = C().pos[k];
    return Array.isArray(A.medidas) ? A.medidas : MEDS_DEF(P ? P.financiera : false);
  }
  // Precio siempre; los múltiplos, los tildados en la ficha (sin tildar no se muestran ni disparan avisos)
  const medsDe = k => { const sel = medsSel(k); return MULT.filter(([m]) => m === "p" || sel.includes(m)); };
  const topesDe = (k, cat) => (G.params.topes_activo || {})[k] || G.params.topes[cat] || null;
  const tesisDe = k => G.tesis[k] && G.tesis[k].original ? G.tesis[k] : null;
  const ultimaEval = k => G.evaluaciones.filter(e => e.key === k).sort((a, b) => (b.fecha + b.id).localeCompare(a.fecha + a.id))[0] || null;
  const excDe = k => G.excepciones.filter(x => x.key === k && !x.cerrada);

  function enNivel(k, d) {
    const A = G.activos[k] || {}, nv = A.niveles, out = [];
    if (nv) (d.meds || MULT).forEach(([m, lab]) => { const v = d[m], n = nv[m]; if (n > 0 && v > 0 && v <= n) out.push(m === "p" ? "precio" : lab); });
    if (A.valuador && A.valuador.compra > 0 && d.precio > 0 && d.precio <= A.valuador.compra) out.push("valor compra");
    return out;
  }
  // ---- Plan de salida: escalones con disparadores (precio o múltiplos, el primero que llegue) y % a vender
  const ESTADOS_SAL = { pendiente: "Pendiente", alcanzado: "Alcanzado", ejecutado: "Ejecutado", descartado: "Descartado" };
  const medLab = m => m === "p" ? "precio" : (MULT.find(x => x[0] === m) || [])[1];
  const salidaDe = k => { const s_ = (G.activos[k] || {}).salida; return s_ && ((s_.escalones || []).length || (s_.caida && s_.caida.activa)) ? s_ : null; };
  function distEsc(e, d) {
    // distancia de la medida más cercana a su objetivo (0 o positiva = alcanzado)
    let best = null;
    (d.meds || MULT).forEach(([m]) => { const o = e[m], v = d[m]; if (o > 0 && v > 0) { const x = v / o - 1; if (!best || x > best.x) best = { x, m }; } });
    return best;
  }
  function revisarSalidas() {
    // Marca (y deja fijos) los escalones que se alcanzaron; vuelve true si hubo cambios
    let camb = false;
    Object.keys(G.activos).forEach(k => {
      const sp = salidaDe(k); if (!sp) return;
      const d = datos(k);
      (sp.escalones || []).forEach(e => {
        if ((e.estado || "pendiente") !== "pendiente") return;
        const por = (d.meds || MULT).filter(([m]) => e[m] > 0 && d[m] > 0 && d[m] >= e[m]).map(([m]) => medLab(m));
        if (por.length) { e.estado = "alcanzado"; e.alcanzado = { fecha: hoy(), por, precio: d.precio }; camb = true; }
      });
    });
    return camb;
  }
  function aVender(k, pct) {
    const P = C().pos[k]; if (!P || !P.held || !(pct > 0)) return null;
    const inst = P.rows.filter(r => r.q > 0).map(r => ({ tk: r.a.ticker, tipo: r.tipo, q: Math.round(r.q * pct / 100 * 100) / 100 }));
    return { usd: P.vU * pct / 100, inst, txt: inst.map(x => `${qf(Math.round(x.q))} ${x.tk}${x.tipo === "CEDEAR" ? " (CEDEAR)" : x.tipo === "Acción EEUU" ? " (acción EE.UU.)" : ""}`).join(" + ") };
  }
  function proximaSalida(k, d) {
    const sp = salidaDe(k); if (!sp) return null;
    const pend = (sp.escalones || []).map((e, i) => ({ e, i })).filter(x => (x.e.estado || "pendiente") === "pendiente");
    if (!pend.length) return null;
    const x = pend[0], ds = distEsc(x.e, d);
    return { i: x.i, e: x.e, dist: ds ? ds.x : null, med: ds ? medLab(ds.m) : null };
  }
  function avisos(k) {
    const P = C().pos[k], d = datos(k), out = [], t = G.tesis[k], tz = tesisDe(k), gl = G.params.globales;
    if (P && P.held) {
      const tp = topesDe(k, P.cat), w = P.wr * 100, wt = P.w * 100, po = pesosObj()[k], aa = G.params.aa;
      if (tp && w > tp[1]) {
        const st = estadoRegla({ id: "pos:" + k, actual: w, tope: tp[1], max: true, ok: false });
        if (st.e === "plan") out.push({ n: "p", t: `A reacomodar al ${dmy(aa.plan_fecha)}: ${fmt(w, 1)}% de la RV, recorte ${fmt(tp[1], 1)}% (objetivo ${fmt(po ? po.obj : tp[0], 1)}%)`, o: 6 });
        else out.push({ n: st.e === "estancado" || st.e === "plazo" ? "a" : "r", t: `Supera recorte (${fmt(w, 1)}% de la RV > ${fmt(tp[1], 1)}%)${st.e === "empeoro" ? ", empeoró desde el inicio del plan" : st.e === "estancado" ? ", sin avance en 6 meses" : st.e === "plazo" ? ", vence el plazo del plan" : ""}: vender hasta ${fmt(tp[0], 1)}%`, o: 1 });
      }
      else if (tp && w > tp[0]) out.push({ n: "a", t: `Sobre tope de compra (${fmt(tp[0], 1)}% de la RV): no ampliar`, o: 5 });
      else if (po && w > po.hi) out.push({ n: "i", t: `Sobre su peso objetivo (${fmt(w, 1)}% > ${fmt(po.hi, 1)}%): no sumar`, o: 8 });
      else if (po && w < po.lo && P.cat !== "APUESTA") out.push({ n: "i", t: `Debajo de su peso objetivo (${fmt(w, 1)}% < ${fmt(po.lo, 1)}%): ampliar si hay señal`, o: 8 });
      if (wt < gl.chica && P.cat !== "APUESTA" && !(t && t.primer_tramo)) out.push({ n: "a", t: `Posición chica (${fmt(wt, 2)}% del total < ${gl.chica}%): subirla o vender`, o: 6 });
      if (!tz) out.push({ n: "a", t: t && t.borrador ? "Tesis en borrador" : "Sin tesis (Saldo inicio)", o: 7 });
      if (excDe(k).length) out.push({ n: "i", t: "Excepción registrada", o: 9 });
    }
    if (tz && tz.color === "roja") out.push({ n: "r", t: "Tesis roja: vender 100%", o: 0 });
    if (tz && tz.color === "amarilla") out.push({ n: "a", t: "Tesis amarilla: no ampliar", o: 3 });
    const sp = salidaDe(k);
    if (sp) {
      (sp.escalones || []).forEach((e, i) => {
        if (e.estado !== "alcanzado") return;
        const av = P && P.held ? aVender(k, e.pct) : null;
        out.push({ n: "r", t: `Salida ${i + 1}.º escalón${e.nombre ? " (" + e.nombre + ")" : ""} alcanzada por ${(e.alcanzado && e.alcanzado.por || []).join(", ")}: vender ${e.pct > 0 ? fmt(e.pct, 0) + "%" : "(falta el %)"}${av ? " ≈ " + av.txt + " · US$ " + fmt(av.usd, 0) : ""}`, o: 2 });
      });
      if (sp.caida && sp.caida.activa && sp.caida.p > 0 && d.precio > 0 && d.precio <= sp.caida.p) out.push({ n: "r", t: `Precio ${fmt(d.precio, 2)} debajo del piso de salida (${fmt(sp.caida.p, 2)}): revisar la tesis`, o: 2 });
    } else if (P && P.held) out.push({ n: "a", t: "Sin plan de salida", o: 7 });
    const niv = enNivel(k, d);
    if (niv.length) {
      const tp = P ? topesDe(k, P.cat) : null;
      const cupo = !P || !P.held || !tp || P.wr * 100 < tp[0];
      const verde = !tz || tz.color === "verde";
      if (P && P.held) out.push({ n: cupo && verde && tz ? "v" : "i", t: `${cupo && verde && tz ? "Señal de ampliación" : "En nivel de compra"}: ${niv.join(", ")}${!cupo ? " (sin cupo)" : ""}${!tz ? " (falta tesis)" : ""}`, o: 4 });
      else out.push({ n: "v", t: "En nivel de compra: " + niv.join(", "), o: 4 });
    }
    if (d.prox_balance) { const dd = dias(hoy(), d.prox_balance); if (dd >= 0 && dd <= G.params.salidas.balance_aviso_dias && (P && P.held || G.tesis[k])) out.push({ n: "i", t: `Balance ${dd === 0 ? "hoy" : "en " + dd + " días"} (${dmy(d.prox_balance)})`, o: 8 }); }
    const venc = tareas().filter(x => x.ticker === k && !x.hecho && x.fecha < hoy());
    if (venc.length) out.push({ n: "a", t: "Revisión trimestral pendiente", o: 6 });
    return out.sort((a, b) => a.o - b.o);
  }
  const BASES = { total: "Total de la cartera", rv: "Renta variable", rf: "Renta fija" };
  const ESTADOS_REGLA = { aviso: "Excedido (solo aviso)", ok: "Cumple", plan: "A reacomodar (plan)", empeoro: "Empeoró desde el inicio del plan", estancado: "Sin avance en 6 meses", plazo: "Vence el plazo del plan", no: "No cumple" };
  const tagsHTML = av => av.map(x => `<span class="tag ${x.n}">${esc(x.t)}</span>`).join(" ");

  // ------------------------------------------------------------------ evaluación
  function evalCalc(x) {
    const U_ = G.params.umbrales, P = x.precio, vi = x.vi || {}, p5 = x.p5 || {};
    const tir = (ok(x.tir) ? x.tir : U_.tir_exigida) / 100, dv = (x.div || 0) / 100;
    const mg = v => v > 0 && P > 0 ? (v - P) / v : null;
    const cg = v => v > 0 && P > 0 ? Math.pow(v / P, 1 / 5) - 1 + dv : null;
    const perd = P - vi.pes, sinPerdida = !(vi.pes > 0) ? false : !(perd > 0);
    const rel = v => !(P > 0 && vi.pes > 0 && v > 0) ? null : sinPerdida ? Infinity : (v - P) / perd;
    const r = {
      margen: { pes: mg(vi.pes), base: mg(vi.base), opt: mg(vi.opt) },
      cagr: { pes: cg(p5.pes), base: cg(p5.base), opt: cg(p5.opt) },
      rel_base: rel(vi.base), rel_opt: rel(vi.opt), sinPerdida, tir
    };
    r.pmax_tir = p5.base > 0 ? p5.base / Math.pow(1 + tir - dv, 5) : null;
    const cal = x.carril !== "Oportunidad";
    const mB = r.margen.base, cB = r.cagr.base;
    r.ok = {
      margen: mB != null && (cal ? (mB >= U_.margen_calidad / 100 - 1e-9 || (mB >= U_.margen_calidad_flex / 100 && cB != null && cB >= tir + U_.flex_puntos / 100)) : mB >= U_.margen_oportunidad / 100 - 1e-9),
      cagr: cB != null && cB >= tir - 1e-9,
      rel_base: r.rel_base != null && r.rel_base >= U_.rel_base - 1e-9,
      rel_opt: r.rel_opt != null && r.rel_opt >= U_.rel_opt - 1e-9
    };
    const lim = [r.pmax_tir, vi.base > 0 ? vi.base * (1 - (cal ? U_.margen_calidad : U_.margen_oportunidad) / 100) : null];
    if (vi.pes > 0 && vi.base > 0) lim.push((vi.base + U_.rel_base * vi.pes) / (1 + U_.rel_base));
    if (vi.pes > 0 && vi.opt > 0) lim.push((vi.opt + U_.rel_opt * vi.pes) / (1 + U_.rel_opt));
    const lv = lim.filter(v => v > 0);
    r.p_todo = lv.length ? Math.min(...lv) : null;
    const completo = P > 0 && vi.pes > 0 && vi.base > 0 && vi.opt > 0 && p5.base > 0;
    if (!completo) r.dictamen = "Faltan datos";
    else if (x.categoria === "ÍNDICE") r.dictamen = "Por asignación";
    else if (x.descartar) r.dictamen = "Descartar";
    else if (r.ok.margen && r.ok.cagr && r.ok.rel_base && r.ok.rel_opt) r.dictamen = r.sinPerdida || r.rel_base >= U_.un_tramo - 1e-9 ? "Aprobada" : "Aprobada en tramos";
    else r.dictamen = "Esperar";
    return r;
  }
  const dictClase = d => d === "Aprobada" || d === "Aprobada en tramos" ? "ok" : d === "Descartar" ? "no" : "warn";

  // ------------------------------------------------------------------ saldo inicio y controles
  function saldoInicio() {
    if (G.saldo_inicio) return false;
    const movs = [];
    for (const a of CFG.activos) {
      const qb = U.cant[a.id] || {};
      for (const b of BROKERS) {
        const q = +qb[b] || 0; if (!q) continue;
        const p = D.precios[a.id] || {};
        movs.push({ id: uid(), fecha: G.inicio, broker: b, aid: a.id, key: ACC.has(a.tipo) ? posKey(a) : a.ticker, tipo: "Saldo inicio", cantidad: q, precio: p.precio || null, moneda: a.moneda, motivo: "Saldo inicio", nota: "Tenencia al empezar a aplicar el reglamento" });
      }
    }
    G.movimientos = movs.concat(G.movimientos);
    G.saldo_inicio = G.inicio;
    return true;
  }
  function generarTrimestrales() {
    let n = false;
    Object.values(C().pos).filter(P => P.held && P.cat !== "ÍNDICE").forEach(P => {
      const pb = datos(P.key).prox_balance;
      if (!pb || pb < G.inicio) return;
      const id = "tri-" + P.key + "-" + pb;
      if (G.controles[id]) return;
      G.controles[id] = { prog: { fecha: addD(pb, G.params.salidas.revision_dias_post_balance), tipo: "Trimestral", titulo: `Revisión trimestral de ${P.key} (balance del ${dmy(pb)})`, ticker: P.key } };
      n = true;
    });
    return n;
  }
  function ultimoHabil(y, m) { const d = new Date(y, m + 1, 0, 12); while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); }
  function tareas() {
    const out = [], ini = G.inicio, hasta = addD(hoy(), 400);
    let d = ini; while (new Date(d + "T12:00:00").getDay() !== 5) d = addD(d, 1);
    for (; d <= hasta; d = addD(d, 7)) out.push({ id: "sem-" + d, fecha: d, tipo: "Semanal", titulo: "Revisión semanal de valores" });
    const i0 = new Date(ini + "T12:00:00");
    for (let k = 0; k < 15; k++) {
      const y = i0.getFullYear() + Math.floor((i0.getMonth() + k) / 12), m = (i0.getMonth() + k) % 12;
      const f = ultimoHabil(y, m); if (f < ini || f > hasta) continue;
      out.push({ id: "men-" + f.slice(0, 7), fecha: f, tipo: "Mensual", titulo: "Revisión mensual de asignación" });
    }
    for (let y = i0.getFullYear(); y <= i0.getFullYear() + 2; y++) { const f = y + "-12-15"; if (f >= ini && f <= hasta) out.push({ id: "anu-" + y, fecha: f, tipo: "Anual", titulo: "Revisión anual integral (y del reglamento)" }); }
    (G.ideas || []).filter(x => x.aviso && x.estado === "Abierta").forEach(x => out.push({ id: "ide-" + x.id + "-" + x.aviso, fecha: x.aviso, tipo: "Idea", titulo: `${LISTAS[x.lista].corto}: ${x.ticker ? x.ticker + " — " : ""}${(x.titulo || "").slice(0, 90)}`, idea: x.id }));
    out.push({ id: "tra-saldo", fecha: "2027-03-15", tipo: "Transición", titulo: "Completar las tesis de Saldo inicio, empezando por las posiciones más grandes" });
    Object.entries(G.controles).forEach(([id, c]) => { if (c.prog) out.push(Object.assign({ id }, c.prog)); });
    G.excepciones.filter(x => x.revisar && !x.cerrada).forEach(x => out.push({ id: "exc-" + x.id, fecha: x.revisar, tipo: "Excepción", titulo: "Revisar excepción: " + x.limite + (x.key ? " (" + x.key + ")" : ""), ticker: x.key }));
    out.forEach(t => { const c = G.controles[t.id]; if (c && c.hecho) { t.hecho = c.hecho; t.nota = c.nota; } });
    return out.sort((a, b) => a.fecha.localeCompare(b.fecha));
  }

  // ------------------------------------------------------------------ asignación y cumplimiento
  // ---- Asset allocation (reglamento v1.1)
  // Peso objetivo de cada posición sobre la renta variable: el objetivo de su grupo repartido en partes iguales,
  // salvo las que tienen un peso cargado a mano en la ficha (el resto del grupo se reparte entre las demás).
  function pesosObj() {
    const c = C(); if (c._po) return c._po;
    const aa = G.params.aa, held = Object.values(c.pos).filter(P => P.held), po = {};
    GRUPOS.forEach(([g]) => {
      const ps = held.filter(P => GRUPO(P.cat) === g), man = ps.filter(P => ok((G.activos[P.key] || {}).peso_obj));
      const sm = man.reduce((s_, P) => s_ + G.activos[P.key].peso_obj, 0), n = ps.length - man.length, resto = Math.max(0, (aa.cat_obj[g] || 0) - sm);
      ps.forEach(P => { const m = (G.activos[P.key] || {}).peso_obj; po[P.key] = { obj: ok(m) ? m : (n ? resto / n : 0), manual: ok(m), grupo: g }; });
    });
    Object.values(po).forEach(o => { const d = Math.max(o.obj * aa.banda_rel / 100, aa.banda_min); o.lo = Math.max(0, o.obj - d); o.hi = o.obj + d; });
    return (c._po = po);
  }
  const desvio = r => r.tipo === "banda" ? (r.actual < r.lo ? r.lo - r.actual : r.actual > r.hi ? r.actual - r.hi : 0) : r.max ? Math.max(0, r.actual - r.tope) : Math.max(0, r.tope - r.actual);
  // Estado de una regla incumplida según el plan de reacomodamiento: lo que ya estaba desviado al empezar el plan
  // se muestra como «a reacomodar» (neutro) salvo que empeore, se estanque 6 meses o se acerque el plazo.
  function estadoRegla(r) {
    if (r.ok) return { e: "ok" };
    const aa = G.params.aa, pb = aa.plan_base, b = pb && pb.vals ? pb.vals[r.id] : null, dv = desvio(r);
    // Cantidad de posiciones: solo aviso, sin plazo ni límite; alerta si la cantidad sube respecto del inicio
    if (r.aviso) return dv > (b || 0) + 1e-9 && b != null ? { e: "empeoro", base: b } : { e: "aviso", base: b };
    if (!(b > 0)) return { e: "no" };
    if (hoy() > aa.plan_fecha) return { e: "no", vencido: true, base: b };
    if (dv > b * 1.10 + (r.cuenta ? 0 : 0.25)) return { e: "empeoro", base: b };
    if (dias(hoy(), aa.plan_fecha) < 92) return { e: "plazo", base: b };
    const f = G.cumplimiento.filter(x => x.vals && x.fecha >= pb.fecha && dias(x.fecha, hoy()) >= 180).slice(-1)[0];
    if (f && f.vals[r.id] != null && dv >= f.vals[r.id] - 1e-6) return { e: "estancado", base: b };
    return { e: "plan", base: b };
  }
  function asignacion() {
    const c = C(), gl = G.params.globales, aa = G.params.aa, reglas = [], po = pesosObj();
    const pos = Object.values(c.pos).filter(P => P.held);
    const add = r => reglas.push(r);
    // 1. Clases sobre el total
    CLASES.forEach(([k, nom]) => { const [obj, lo, hi] = aa.clases[k]; add({ id: "clase:" + k, grupo: "Clase", base: "total", nombre: nom, actual: c.total ? c.clU[k] / c.total * 100 : 0, obj, lo, hi, tipo: "banda", usd: c.total }); });
    // 2. Categorías sobre la renta variable
    GRUPOS.forEach(([g, nom]) => { const ps = pos.filter(P => GRUPO(P.cat) === g), obj = aa.cat_obj[g] || 0; add({ id: "cat:" + g, grupo: "Categoría", base: "rv", nombre: nom, n: ps.length, actual: ps.reduce((s_, P) => s_ + P.wr * 100, 0), obj, lo: Math.max(0, obj - aa.cat_banda), hi: obj + aa.cat_banda, tipo: "banda", usd: c.rvU }); });
    // 3. Posiciones sobre la renta variable
    pos.forEach(P => { const tp = topesDe(P.key, P.cat), o = po[P.key] || {}; if (tp) add({ id: "pos:" + P.key, grupo: "Posición", base: "rv", nombre: P.key + " (" + (P.cat || "sin categoría") + ")", key: P.key, actual: P.wr * 100, tot: P.w * 100, tope: tp[1], compra: tp[0], obj: o.obj, lo: o.lo, hi: o.hi, max: true }); });
    const sec = {};
    pos.filter(P => P.cat !== "ÍNDICE").forEach(P => { sec[P.sector] = (sec[P.sector] || 0) + P.wr * 100; });
    Object.entries(sec).forEach(([s_, w]) => add({ id: "sec:" + s_, grupo: "Sector", base: "rv", nombre: s_, actual: w, tope: aa.sector_rv, max: true }));
    (G.params.temas || []).forEach(t => { const w = pos.filter(P => t.tickers.includes(P.key)).reduce((s_, P) => s_ + P.wr * 100, 0); add({ id: "tema:" + t.nombre, grupo: "Tesis temática", base: "rv", nombre: t.nombre, actual: w, tope: aa.temas_rv, max: true }); });
    add({ id: "china", grupo: "RV otros", base: "rv", nombre: "China (acciones y CEDEARs)", actual: pos.filter(P => P.pais === "China").reduce((s_, P) => s_ + P.wr * 100, 0), tope: aa.china_rv, max: true });
    add({ id: "posiciones", grupo: "RV otros", base: "rv", nombre: "Posiciones de renta variable", actual: pos.length, tope: gl.posiciones, max: true, cuenta: true, aviso: true });
    // 4. Renta fija sobre la renta fija
    const rfR = c.rows.filter(r => r.clase === "rf" && r.vU > 0), rfU = rfR.reduce((s_, r) => s_ + r.vU, 0), prf = f => rfU ? rfR.filter(f).reduce((s_, r) => s_ + r.vU, 0) / rfU * 100 : 0;
    add({ id: "rf:soberanos", grupo: "Renta fija", base: "rf", nombre: "Bonos soberanos", actual: prf(r => r.a.soberano), tope: aa.rf.soberanos, max: true });
    add({ id: "rf:on", grupo: "Renta fija", base: "rf", nombre: "Obligaciones negociables", actual: prf(r => r.tipo === "ON"), tope: aa.rf.on, max: true });
    const emOn = {}; rfR.filter(r => r.tipo === "ON").forEach(r => { emOn[r.a.emisor] = (emOn[r.a.emisor] || 0) + r.vU; });
    Object.entries(emOn).forEach(([e, v]) => add({ id: "rfe:" + e, grupo: "Emisor de ON", base: "rf", nombre: e, actual: rfU ? v / rfU * 100 : 0, tope: aa.rf.emisor_on, max: true }));
    // 5. Globales sobre el total
    const sumR = f => c.rows.filter(f).reduce((s_, r) => s_ + r.w * 100, 0);
    add({ id: "g:argentina", grupo: "Global", base: "total", nombre: "Argentina total (acciones, bonos, ON y FCI que no son liquidez)", actual: sumR(r => r.a.pais === "Argentina" && r.clase !== "liq"), tope: gl.argentina, meta: gl.argentina_meta, max: true });
    add({ id: "g:energia", grupo: "Global", base: "total", nombre: "Energía argentina", actual: sumR(r => r.a.energia_ar), tope: gl.energia_ar, max: true });
    const emi = {};
    c.rows.filter(r => r.a.pais === "Argentina" && (r.tipo === "Acción argentina" || r.tipo === "ON" || r.tipo === "CEDEAR")).forEach(r => { emi[r.a.emisor] = (emi[r.a.emisor] || 0) + r.w * 100; });
    Object.entries(emi).filter(([, w]) => w > 0).forEach(([e, w]) => add({ id: "em:" + e, grupo: "Emisor argentino", base: "total", nombre: e, actual: w, tope: gl.emisor_ar, max: true }));
    reglas.forEach(r => {
      r.ok = r.tipo === "banda" ? r.actual >= r.lo - 1e-9 && r.actual <= r.hi + 1e-9 : r.max ? r.actual <= r.tope + 1e-9 : r.actual >= r.tope - 1e-9;
      r.exceso = r.cuenta ? 0 : r.tipo === "banda" ? 0 : r.max ? Math.max(0, r.actual - r.tope) : 0;
      r.exc = r.key ? excDe(r.key).length > 0 : G.excepciones.some(x => !x.cerrada && x.limite === r.nombre);
      r.st = estadoRegla(r);
    });
    const cumplidas = reglas.filter(r => r.ok).length;
    return { reglas, pos, pctReglas: reglas.length ? cumplidas / reglas.length : 1, cumplidas, total: reglas.length, nPlan: reglas.filter(r => r.st.e === "plan").length, nAlerta: reglas.filter(r => !r.ok && r.st.e !== "plan").length,
      exceso: reglas.filter(r => r.grupo === "Posición").reduce((s_, r) => s_ + r.exceso, 0) / 100, liq: c.total ? c.clU.liq / c.total * 100 : 0, rfU };
  }
  function fotoCumpl(fecha, nota) {
    const A = asignacion(), cats = {}, clases = {}, vals = {};
    A.reglas.forEach(r => { if (r.grupo === "Categoría") cats[r.id.slice(4)] = r.actual; if (r.grupo === "Clase") clases[r.id.slice(6)] = r.actual; if (!r.ok) vals[r.id] = desvio(r); });
    G.cumplimiento.push({ fecha, reglas: A.pctReglas, exceso: A.exceso, nota, cats, clases, vals });
  }
  // Primera vez con v1.1: topes por posición pasan a la base de renta variable (×1,5) y se toma la foto de inicio del plan
  function migrarAA() {
    const aa = G.params.aa; let c_ = false;
    if (!aa.topes_rv) {
      G.params.topes = { "ÍNDICE": [30, 37], "CORE": [15, 18], "CERCA DE CORE": [10, 13], "CÍCLICAS": [7, 9], "RIESGO": [7, 9], "TURNAROUND": [7, 9], "ARGENTINA": [7, 9], "APUESTA": [4, 5] };
      const ta = {}; Object.entries(G.params.topes_activo || {}).forEach(([k, v]) => { ta[k] = v[0] === 7 && v[1] === 9 ? [10, 13] : v.map(x => Math.round(x * 1.5 * 2) / 2); });
      G.params.topes_activo = ta;
      G.params.globales.posiciones = 20;
      aa.topes_rv = true; c_ = true;
    }
    if (!aa.plan_base) {
      _C = null; const A = asignacion(), vals = {};
      A.reglas.filter(r => !r.ok).forEach(r => { vals[r.id] = desvio(r); });
      aa.plan_base = { fecha: hoy(), vals }; _C = null; c_ = true;
    }
    return c_;
  }
  // ¿Dónde pongo la próxima plata? Reparte un monto entre las categorías con faltante y, dentro de cada una,
  // entre las posiciones más lejos de su objetivo, sin pasar el tope de compra y solo con tesis verde o sin tesis.
  function proximaPlata(monto) {
    const c = C(), aa = G.params.aa, po = pesosObj(), held = Object.values(c.pos).filter(P => P.held), RV2 = c.rvU + monto, res = [], gdef = {};
    const elig = P => { const tz = tesisDe(P.key); if (tz && tz.color !== "verde") return false; const tp = topesDe(P.key, P.cat); return !(tp && P.wr * 100 >= tp[0]); };
    GRUPOS.forEach(([g]) => { const cur = held.filter(P => GRUPO(P.cat) === g).reduce((s_, P) => s_ + P.vU, 0); gdef[g] = Math.max(0, (aa.cat_obj[g] || 0) / 100 * RV2 - cur); });
    const totDef = Object.values(gdef).reduce((a, b) => a + b, 0);
    let usado = 0;
    if (totDef > 0) GRUPOS.forEach(([g]) => {
      let asig = Math.min(gdef[g], monto * gdef[g] / totDef);
      const ps = held.filter(P => GRUPO(P.cat) === g && elig(P)).map(P => { const tp = topesDe(P.key, P.cat), cap = tp ? Math.max(0, tp[0] / 100 * RV2 - P.vU) : Infinity, o = po[P.key] || { obj: 0 }; return { P, def: Math.min(Math.max(0, o.obj / 100 * RV2 - P.vU), cap) }; }).filter(x => x.def > 0.5);
      // pocas compras y de un tamaño razonable: hasta 3 por categoría, las más lejos de su objetivo, mínimo ~10% del monto
      const minT = Math.max(150, monto * 0.10), kMax = Math.max(1, Math.min(3, Math.floor(asig / minT)));
      const top = ps.sort((x, y) => y.def - x.def).slice(0, kMax);
      const sd = top.reduce((s_, x) => s_ + x.def, 0); if (!sd) return;
      asig = Math.min(asig, sd);
      top.forEach(x => { const m = Math.min(x.def, asig * x.def / sd); if (m >= 1) { res.push({ k: x.P.key, cat: x.P.cat, grupo: g, m, antes: x.P.wr, despues: (x.P.vU + m) / RV2, obj: (po[x.P.key] || {}).obj }); usado += m; } });
    });
    return { res: res.sort((a, b) => b.m - a.m), resto: Math.max(0, monto - usado) };
  }

  // ------------------------------------------------------------------ guardado
  async function subir(path, contenido, mensaje) {
    const tok = ls.get(LK.gh); if (!tok) throw new Error("sin clave");
    const url = `https://api.github.com/repos/${REPO}/contents/${path}`;
    const h = { Authorization: "Bearer " + tok, Accept: "application/vnd.github+json" };
    let sha;
    const g = await fetch(url + "?ref=main&t=" + Date.now(), { headers: h, cache: "no-store" });
    if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error("GitHub " + g.status);
    const p = await fetch(url, { method: "PUT", headers: h, body: JSON.stringify({ message: mensaje, content: utf8b64(contenido), sha, branch: "main" }) });
    if (!p.ok) { let m = p.status; try { m = (await p.json()).message || m; } catch (e) {} throw new Error("GitHub: " + m); }
  }
  async function guardar() {
    if (PRUEBA) { banner("Esta es la copia de prueba: no guarda nada. Los cambios se pierden al recargar."); return; }
    const btn = $("btnGuardar"); btn.disabled = true;
    try {
      G.actualizado = new Date().toISOString();
      if (!ls.get(LK.gh)) {
        ls.set(LK.gborr, JSON.stringify({ G, guardado: false }));
        banner("Los cambios quedaron guardados en este aparato. Para que queden en GitHub y se vean en tus otros aparatos, cargá la clave de GitHub en <a href='#ajustes'>Ajustes</a> y volvé a tocar «Guardar cambios».");
        return;
      }
      const f = await cifrar(G, KEY, CENC.salt, CENC.iter);
      await subir(F_G, JSON.stringify(f, null, 1) + "\n", "Gestión: datos (cifrados)");
      GENC = f; GKEY_ALT = null;
      const nuevos = Object.keys(G.activos).filter(k => !(TK && TK.tickers || []).includes(k) && !C().pos[k]);
      if (nuevos.length && TK) {
        TK.tickers = TK.tickers.concat(nuevos).sort();
        try { await subir(F_T, JSON.stringify(TK, null, 1) + "\n", "Gestión: tickers de seguimiento"); } catch (e) { /* se reintenta en el próximo guardado */ }
      }
      dirty = false; $("barGuardar").hidden = true;
      ls.set(LK.gborr, JSON.stringify({ G, guardado: true }));
      banner("Guardado en GitHub. En un par de minutos se ve igual en todos tus aparatos.", true);
    } catch (e) { banner("No se pudo guardar: " + esc(e.message) + ". Los cambios siguen en este aparato."); }
    finally { btn.disabled = false; }
  }
  $("btnGuardar").addEventListener("click", guardar);
  window.addEventListener("beforeunload", e => { if (dirty && !PRUEBA && ls.get(LK.gh)) { e.preventDefault(); e.returnValue = ""; } });

  // ------------------------------------------------------------------ exportación
  const xn = (v, z) => ok(v) ? (z ? { v: Math.round(v * 1e6) / 1e6, t: "n", z } : Math.round(v * 1e6) / 1e6) : null;
  async function xls(nombre, hojas) { try { await Exportar.excel(nombre + "_" + Exportar.hoy() + ".xlsx", hojas); } catch (e) { banner(esc(e.message)); } }
  const pdf = t => Exportar.pdf(t + " " + Exportar.hoy());
  function hojasTodo() {
    const c = C(), A = asignacion();
    const h = [];
    const po = pesosObj();
    h.push({ nombre: "Cartera", filas: [["Activo", "Nombre", "Categoría", "Valor US$", "% renta variable", "% total", "Peso objetivo (RV)", "Banda mín.", "Banda máx.", "Tope compra (RV)", "Recorte (RV)", "Precio US$", "P/E LTM", "P/E NTM", "EV/EBITDA", "Dist. media 200", "Tesis", "Avisos"]].concat(
      Object.values(c.pos).filter(P => P.held).sort((a, b) => b.vU - a.vU).map(P => { const d = datos(P.key), tp = topesDe(P.key, P.cat) || [], t = tesisDe(P.key), o = po[P.key] || {}; return [P.key, P.nombre, P.cat, xn(P.vU), xn(P.wr, "0.00%"), xn(P.w, "0.00%"), xn(o.obj / 100, "0.00%"), xn(o.lo / 100, "0.00%"), xn(o.hi / 100, "0.00%"), xn(tp[0] / 100, "0.0%"), xn(tp[1] / 100, "0.0%"), xn(d.precio), xn(d.l), xn(d.n), xn(d.e), xn(d.dist, "0.0%"), t ? COLORES[t.color] : "Sin tesis", avisos(P.key).map(a => a.t).join(" · ")]; })) });
    h.push({ nombre: "Seguimiento", filas: [["Activo", "Nombre", "Precio US$", "P/E LTM", "P/E NTM", "EV/EBITDA", "Nivel precio", "Nivel P/E NTM", "Nivel P/E LTM", "Nivel EV/EBITDA", "Valor intrínseco", "Valor compra", "Última evaluación", "Señales"]].concat(
      Object.keys(G.activos).filter(k => !(c.pos[k] && c.pos[k].held)).sort().map(k => { const A_ = G.activos[k], d = datos(k), nv = A_.niveles || {}, va = A_.valuador || {}, ev = ultimaEval(k); return [k, A_.nombre || "", xn(d.precio), xn(d.l), xn(d.n), xn(d.e), xn(nv.p), xn(nv.n), xn(nv.l), xn(nv.e), xn(va.vi), xn(va.compra), ev ? ev.r.dictamen + " (" + dmy(ev.fecha) + ")" : "", avisos(k).map(a => a.t).join(" · ")]; })) });
    h.push({ nombre: "Evaluaciones", filas: [["Fecha", "Activo", "Categoría", "Carril", "Precio", "TIR exigida", "VI pesimista", "VI base", "VI optimista", "Precio 5a pes.", "Precio 5a base", "Precio 5a opt.", "Margen base", "CAGR base", "Rel. base/pes.", "Rel. opt./pes.", "Precio máx. (TIR)", "Precio que cumple todo", "Dictamen", "Nota"]].concat(
      G.evaluaciones.slice().sort((a, b) => b.fecha.localeCompare(a.fecha)).map(e => [e.fecha, e.key, e.categoria, e.carril, xn(e.precio), xn(e.tir / 100, "0.0%"), xn(e.vi.pes), xn(e.vi.base), xn(e.vi.opt), xn(e.p5.pes), xn(e.p5.base), xn(e.p5.opt), xn(e.r.margen.base, "0.0%"), xn(e.r.cagr.base, "0.0%"), e.r.sinPerdida ? "sin pérdida" : xn(e.r.rel_base), e.r.sinPerdida ? "sin pérdida" : xn(e.r.rel_opt), xn(e.r.pmax_tir), xn(e.r.p_todo), e.r.dictamen, e.nota || ""])) });
    h.push({ nombre: "Tesis", filas: [["Activo", "Tipo", "Fecha", "Color", "Por qué entro / qué espero", "Condiciones", "Precio entrada", "Obj. base precio", "Obj. opt. precio", "Obj. base vigente", "Obj. opt. vigente", "Tamaño objetivo", "Tramos"]].concat(
      Object.entries(G.tesis).filter(([, t]) => t.original).map(([k, t]) => { const o = t.original; return [k, o.tipo, o.fecha, COLORES[t.color], o.porque, (o.condiciones || []).map(c => `${c.tipo}: ${c.indicador} ${c.esperado} (ruptura ${c.ruptura})`).join(" | "), xn(o.entrada.p), xn(o.base.p), xn(o.opt.p), xn(t.vigente.base.p), xn(t.vigente.opt.p), xn(o.tamano / 100, "0.0%"), o.tramos]; })) });
    const rev = []; Object.entries(G.tesis).forEach(([k, t]) => (t.revisiones || []).forEach(r => rev.push([r.fecha, k, COLORES[r.color], r.texto, xn(r.base && r.base.p), xn(r.opt && r.opt.p)])));
    h.push({ nombre: "Revisiones", filas: [["Fecha", "Activo", "Color", "Texto", "Obj. base precio", "Obj. opt. precio"]].concat(rev.sort((a, b) => b[0].localeCompare(a[0]))) });
    h.push({ nombre: "Movimientos", filas: [["Fecha", "Activo", "Instrumento", "Broker", "Tipo", "Cantidad", "Precio", "Moneda", "Motivo", "Nota"]].concat(G.movimientos.slice().sort((a, b) => b.fecha.localeCompare(a.fecha)).map(m => [m.fecha, m.key, m.aid, m.broker, m.tipo, xn(m.cantidad), xn(m.precio), m.moneda, m.motivo, m.nota || ""])) });
    h.push({ nombre: "Asignación", filas: [["Grupo", "Base", "Límite", "Actual", "% del total", "Objetivo", "Mínimo / banda", "Tope / máximo", "Estado", "Desvío al inicio del plan", "Excepción"]].concat(A.reglas.map(r => [r.grupo, BASES[r.base], r.nombre, r.cuenta ? r.actual : xn(r.actual / 100, "0.00%"), xn(ok(r.tot) ? r.tot / 100 : null, "0.00%"), xn(ok(r.obj) ? r.obj / 100 : null, "0.00%"), xn(r.tipo === "banda" || r.grupo === "Posición" ? (ok(r.lo) ? r.lo / 100 : null) : (!r.max ? r.tope / 100 : null), "0.00%"), r.cuenta ? r.tope : xn(r.tipo === "banda" ? r.hi / 100 : r.max ? r.tope / 100 : null, "0.0%"), ESTADOS_REGLA[r.st.e], xn(ok(r.st.base) && !r.cuenta ? r.st.base / 100 : r.st.base, r.cuenta ? null : "0.00%"), r.exc ? "Sí" : ""])) });
    h.push({ nombre: "Controles", filas: [["Fecha", "Tipo", "Control", "Hecho el", "Nota"]].concat(tareas().filter(t => t.fecha <= addD(hoy(), 60) || t.hecho).map(t => [t.fecha, t.tipo, t.titulo, t.hecho || "", t.nota || ""])) });
    h.push({ nombre: "Cumplimiento", filas: [["Fecha", "Reglas cumplidas", "Exceso en posiciones", ...CLASES.map(([k]) => "Clase " + k.toUpperCase()), ...GRUPOS.map(([, n]) => n + " (% RV)"), "Nota"]].concat(G.cumplimiento.map(x => [x.fecha, xn(x.reglas, "0.0%"), xn(x.exceso, "0.00%"), ...CLASES.map(([k]) => xn(x.clases && ok(x.clases[k]) ? x.clases[k] / 100 : null, "0.0%")), ...GRUPOS.map(([g]) => xn(x.cats && ok(x.cats[g]) ? x.cats[g] / 100 : null, "0.0%")), x.nota || ""])) });
    h.push({ nombre: "Excepciones", filas: [["Límite", "Activo", "Justificación", "Plan", "Revisar el", "Estado"]].concat(G.excepciones.map(x => [x.limite, x.key || "", x.justificacion, x.plan, x.revisar, x.cerrada ? "Cerrada" : "Abierta"])) });
    h.push({ nombre: "Salidas", filas: [["Activo", "% renta variable", "Precio US$", "Escalón", "Nombre", ...MULT.map(([, lab]) => lab + " ≥"), "Vender %", "Estado", "Fecha estado", "Distancia", "Medida más cercana", "≈ US$ a vender", "Piso", "Piso activo"]].concat(
      filasSalidas().filter(x => x.sp).flatMap(x => (x.sp.escalones || []).map((e, i) => { const ds = (e.estado || "pendiente") === "pendiente" ? distEsc(e, x.d) : null, av = x.P && x.P.held ? aVender(x.k, e.pct) : null; return [x.k, x.P && x.P.held ? xn(x.P.wr, "0.00%") : null, xn(x.d.precio), i + 1, e.nombre || "", ...MULT.map(([m]) => xn(e[m])), xn(e.pct), ESTADOS_SAL[e.estado || "pendiente"], (e.alcanzado || e.ejecutado || e.descartado || {}).fecha || "", ds ? xn(ds.x, "0.0%") : null, ds ? medLab(ds.m) : "", av ? xn(av.usd) : null, xn(x.sp.caida && x.sp.caida.p), x.sp.caida && x.sp.caida.activa ? "Sí" : "No"]; })))
      .concat(filasSalidas().filter(x => !x.sp).map(x => [x.k, xn(x.P.wr, "0.00%"), xn(x.d.precio), "", "Sin plan de salida"])) });
    h.push({ nombre: "Ideas", filas: [["Lista", "Fecha", "Ticker", "Tipo", "Idea", "Qué analizo / análisis", "Qué seguir", "Causa", "Por qué no entro", "Precio de entrada", "Aviso", "Estado", "Notas"]].concat((G.ideas || []).slice().sort((a, b) => b.fecha.localeCompare(a.fecha)).map(x => [LISTAS[x.lista].nombre, x.fecha, x.ticker || "", x.tipo || "", x.titulo || "", x.detalle || "", x.seguir || "", x.causa || "", x.condicion || "", xn(x.precio_entrada), x.aviso || "", x.estado, (x.notas || []).map(n => n.fecha + ": " + n.texto).join(" | ")])) });
    return h;
  }

  // ------------------------------------------------------------------ vistas
  function render() {
    _C = null;
    if (G && revisarSalidas()) cambio(false);
    const h = (location.hash || "#inicio").slice(1), [v, arg] = h.split("/");
    document.querySelectorAll("#nav a").forEach(a => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v || (v === "ficha" && a.getAttribute("href") === "#inicio") || (v === "tesis" && a.getAttribute("href") === "#inicio") ? "page" : "false"));
    const fn = { inicio: vInicio, ideas: vIdeas, salidas: vSalidas, ficha: vFicha, evaluar: vEvaluar, tesis: vTesis, movimientos: vMovs, asignacion: vAsig, controles: vControles, parametros: vParams, ajustes: vAjustes }[v] || vInicio;
    try { fn(arg ? decodeURIComponent(arg) : null); } catch (e) { $("main").innerHTML = `<div class="banner">Error al mostrar esta pantalla: ${esc(e.message)}</div>`; console.error(e); }
  }
  const on = (sel, ev, f) => document.querySelectorAll(sel).forEach(el => el.addEventListener(ev, f));
  const kpi = (k, v, s) => `<div class="kpi"><span class="k">${k}</span><span class="v">${v}</span>${s ? `<span class="s">${s}</span>` : ""}</div>`;
  const barra = (w, tp) => { if (!tp) return ""; const mxv = Math.max(tp[1] * 1.25, w); const cl = w > tp[1] ? "r" : w > tp[0] ? "a" : ""; return `<div class="pbar" title="Tope de compra ${fmt(tp[0], 1)}% · recorte ${fmt(tp[1], 1)}%"><div class="fi ${cl}" style="width:${Math.min(100, w / mxv * 100)}%"></div><div class="mk" style="left:${tp[0] / mxv * 100}%"></div><div class="mk" style="left:${tp[1] / mxv * 100}%"></div></div>`; };
  const tesisCel = k => { const t = tesisDe(k); return t ? `<span class="dot ${t.color}"></span>${COLORES[t.color]}` : (G.tesis[k] && G.tesis[k].borrador ? '<span class="muted">borrador</span>' : '<span class="muted">sin tesis</span>'); };
  const dist = (v, ref) => v > 0 && ref > 0 ? v / ref - 1 : null;
  const dsal = x => !ok(x) ? '<span class="muted">—</span>' : `<span class="${x >= 0 ? "down" : x >= -0.10 ? "warn" : ""}">${pcs(x, 1)}</span>`;
  const salCel = (k, d) => {
    const sp = salidaDe(k); if (!sp) return '<span class="muted">sin plan</span>';
    if ((sp.escalones || []).some(e => e.estado === "alcanzado")) return '<span class="tag r">alcanzada</span>';
    const pr = proximaSalida(k, d); if (!pr) return '<span class="muted">—</span>';
    return pr.dist == null ? `<span class="muted">${pr.i + 1}.º · sin dato</span>` : `${dsal(pr.dist)}<small class="muted" style="display:block">${pr.i + 1}.º · ${esc(pr.med)}</small>`;
  };

  // ---- Inicio
  function vInicio() {
    const c = C(), A = asignacion(), vista = ls.get(LK.vista) || "cartera";
    const held = Object.values(c.pos).filter(P => P.held).sort((a, b) => b.vU - a.vU);
    const tar = tareas(), venc = tar.filter(t => !t.hecho && t.fecha < hoy()), prox = tar.filter(t => !t.hecho && t.fecha >= hoy() && t.fecha <= addD(hoy(), 7));
    const att = [];
    const chicas = [];
    held.forEach(P => avisos(P.key).filter(a => a.n === "r" || a.n === "v" || (a.n === "a" && !/Sin tesis|borrador|Sin plan de salida/.test(a.t))).forEach(a => { if (/^Posición chica/.test(a.t)) chicas.push(P.key); else att.push({ n: a.n, k: P.key, t: a.t }); }));
    const sinT = held.filter(P => !tesisDe(P.key)).length, sinS = held.filter(P => !salidaDe(P.key)).map(P => P.key);
    Object.keys(G.activos).filter(k => !(c.pos[k] && c.pos[k].held)).forEach(k => { const n = enNivel(k, datos(k)); if (n.length >= 2 || n.includes("valor compra")) att.push({ n: "v", k, t: "Seguimiento en nivel de compra: " + n.join(", ") }); });
    const ideasAv = (G.ideas || []).filter(x => x.estado === "Abierta").map(x => {
      const r = [];
      if (x.aviso && x.aviso <= addD(hoy(), 3)) r.push({ n: x.aviso < hoy() ? "r" : "a", t: `${x.aviso < hoy() ? "Aviso vencido" : "Aviso"} (${dmy(x.aviso)})` });
      if (x.lista === "espera" && x.precio_entrada > 0 && x.ticker) { const d = datos(x.ticker); if (d.precio > 0 && d.precio <= x.precio_entrada) r.push({ n: "v", t: `Precio ${fmt(d.precio, 2)} en o debajo del precio de entrada (${fmt(x.precio_entrada, 2)})` }); }
      return r.map(a => Object.assign(a, { x }));
    }).flat();
    const orden = { r: 0, a: 1, v: 2, i: 3 };
    att.sort((a, b) => orden[a.n] - orden[b.n]);
    let html = `<div class="kpis">
      ${kpi("Cartera total", usd(c.total), "dólar MEP " + fmt(c.mep, 1))}
      ${kpi("Posiciones RV", held.length + " / " + G.params.globales.posiciones, held.length > G.params.globales.posiciones ? `<span class="warn">${held.length - G.params.globales.posiciones} de más (solo aviso)</span>` : "dentro del máximo")}
      ${kpi("Reglas cumplidas", pc(A.pctReglas, 0), A.cumplidas + " de " + A.total)}
      ${kpi("Renta variable", fmt(c.total ? c.rvU / c.total * 100 : 0, 1) + "%", "objetivo " + fmt(G.params.aa.clases.rv[0], 0) + "% · " + usd(c.rvU))}
      ${kpi("Plan al " + dmy(G.params.aa.plan_fecha), A.nPlan + " a reacomodar", A.nAlerta ? `<span class="warn">${A.nAlerta} fuera del plan</span>` : "sin alertas")}
      ${kpi("Tesis cargadas", (held.length - sinT) + " / " + held.length, sinT ? "faltan " + sinT : "completas")}
      ${kpi("Controles", venc.length ? `<span class="down">${venc.length} vencidos</span>` : "al día", prox.length + " en los próximos 7 días")}
    </div>`;
    const nR = att.filter(a => a.n === "r").length, nA = att.filter(a => a.n === "a").length + (held.length > G.params.globales.posiciones ? 1 : 0) + (chicas.length ? 1 : 0) + (sinT ? 1 : 0) + (sinS.length ? 1 : 0), nV = att.filter(a => a.n === "v").length;
    const abiertoAt = ls.get("gestion.atencion") === "1";
    html += `<details class="box" id="atencion" ${abiertoAt ? "open" : ""}><summary><span style="font-family:var(--f-display);font-size:19px;font-weight:700">Requiere atención</span> <span class="note">— ${[venc.length ? `<span class="down">${venc.length} ${venc.length === 1 ? "control vencido" : "controles vencidos"}</span>` : "", nR ? `<span class="down">${nR} ${nR === 1 ? "roja" : "rojas"}</span>` : "", nA ? `<span class="warn">${nA} ${nA === 1 ? "amarilla" : "amarillas"}</span>` : "", nV ? `<span class="up">${nV} en nivel de compra</span>` : "", ideasAv.length ? `<span class="warn">${ideasAv.length} de ideas</span>` : ""].filter(Boolean).join(" · ") || "nada pendiente"}</span></summary>
      <p class="note" style="margin:8px 0">Señales, no órdenes: la decisión es tuya y se registra con su motivo.</p>`;
    if (venc.length || att.length || chicas.length || sinT || sinS.length || ideasAv.length || A.nPlan || held.length > G.params.globales.posiciones) {
      html += `<ul class="al">${ideasAv.map(a => `<li class="${a.n}"><a href="#ideas/${a.x.lista}"><b>${esc(a.x.ticker || LISTAS[a.x.lista].corto)}</b> — ${esc(LISTAS[a.x.lista].corto)}: ${esc((a.x.titulo || "").slice(0, 80))} · ${esc(a.t)}</a></li>`).join("")}${venc.slice(0, 6).map(t => `<li class="a"><a href="#controles">Control vencido (${dmy(t.fecha)}): ${esc(t.titulo)}</a></li>`).join("")}${chicas.length ? `<li class="a">Posiciones chicas (menos de ${G.params.globales.chica}%): subirlas o venderlas — ${chicas.map(k => `<a href="#ficha/${encodeURIComponent(k)}"><b>${esc(k)}</b></a>`).join(", ")}</li>` : ""}${held.length > G.params.globales.posiciones ? `<li class="a"><a href="#asignacion">Tenés ${held.length} posiciones de renta variable: ${held.length - G.params.globales.posiciones} más que el máximo de ${G.params.globales.posiciones}. No limita compras; conviene ir consolidando.</a></li>` : ""}${A.nPlan ? `<li class="p"><a href="#asignacion">Plan de reacomodamiento: ${A.nPlan} ${A.nPlan === 1 ? "punto" : "puntos"} a corregir antes del ${dmy(G.params.aa.plan_fecha)} (sin urgencia)</a></li>` : ""}${sinT ? `<li class="a">Tesis de Saldo inicio pendientes: ${sinT} posiciones (plazo: próxima revisión trimestral)</li>` : ""}${sinS.length ? `<li class="a"><a href="#salidas">Posiciones sin plan de salida (${sinS.length}): ${sinS.slice(0, 12).map(esc).join(", ")}${sinS.length > 12 ? "…" : ""}</a></li>` : ""}${att.slice(0, 30).map(a => `<li class="${a.n === "i" ? "" : a.n}"><a href="#ficha/${encodeURIComponent(a.k)}"><b>${esc(a.k)}</b> — ${esc(a.t)}</a></li>`).join("")}</ul>`;
      if (att.length > 30) html += `<p class="note">y ${att.length - 30} más en las tablas.</p>`;
    } else html += `<p class="muted">Nada pendiente. Si todo está en orden, no se opera.</p>`;
    html += `</details>`;
    html += `<section class="card"><div class="row between"><div class="seg" role="group" aria-label="Lista">
      <button type="button" data-v="cartera" aria-pressed="${vista === "cartera"}">En cartera (${held.length})</button>
      <button type="button" data-v="seg" aria-pressed="${vista === "seg"}">Seguimiento (${Object.keys(G.activos).filter(k => !(c.pos[k] && c.pos[k].held)).length})</button></div>
      <div class="row noprint"><input class="in" id="buscar" placeholder="Buscar ticker" aria-label="Buscar ticker" style="width:140px"><button class="btn" id="xInicio">Excel</button><button class="btn" id="pInicio">PDF</button></div></div><div class="scroll sticky">`;
    if (vista === "cartera") {
      const po = pesosObj();
      html += `<table class="t" id="tbl"><thead><tr><th>Activo</th><th class="l">Categoría</th><th title="Peso sobre la renta variable, con sus topes de compra y recorte">% RV</th><th>% total</th><th title="Peso objetivo sobre la renta variable">Objetivo</th><th>Precio US$</th><th>Día</th><th>P/E NTM</th><th>vs nivel precio</th><th>vs valor compra</th><th>Próxima salida</th><th>Tesis</th><th class="l">Situación</th></tr></thead><tbody>`;
      html += held.map(P => {
        const d = datos(P.key), nv = (G.activos[P.key] || {}).niveles || {}, va = (G.activos[P.key] || {}).valuador || {}, t = tesisDe(P.key), tp = topesDe(P.key, P.cat);
        return `<tr class="clic" data-k="${esc(P.key)}"><td class="tk">${esc(P.key)}<small>${esc(P.nombre)}${P.local ? " · " + esc(P.local) + " en BYMA" : ""}</small></td><td class="txt">${esc(P.cat)}</td>
        <td>${fmt(P.wr * 100, 2)}%${barra(P.wr * 100, tp)}</td><td class="muted">${fmt(P.w * 100, 2)}%</td><td>${po[P.key] ? fmt(po[P.key].obj, 1) + "%" : "—"}</td><td>${d.moneda === "USD" ? fmt(d.precio, 2) : '<span class="muted">' + fmt(d.precio, 1) + " " + esc(d.moneda) + "</span>"}</td><td>${pcc(d.var_dia)}</td><td>${mx(d.n)}</td>
        <td>${pcc(dist(d.precio, nv.p))}</td><td>${pcc(dist(d.precio, va.compra))}</td><td>${salCel(P.key, d)}</td><td class="txt">${tesisCel(P.key)}</td><td class="tags">${tagsHTML(avisos(P.key))}</td></tr>`;
      }).join("");
      html += `</tbody></table>`;
    } else {
      const keys = Object.keys(G.activos).filter(k => !(c.pos[k] && c.pos[k].held)).sort();
      html += `<table class="t" id="tbl"><thead><tr><th>Activo</th><th>Precio US$</th><th>Día</th><th>P/E NTM</th><th>P/E LTM</th><th>EV/EBITDA</th><th>vs nivel precio</th><th>vs valor compra</th><th>vs valor intrínseco</th><th class="l">Última evaluación</th><th class="l">Señales</th></tr></thead><tbody>`;
      html += keys.map(k => {
        const A_ = G.activos[k], d = datos(k), nv = A_.niveles || {}, va = A_.valuador || {}, ev = ultimaEval(k);
        return `<tr class="clic" data-k="${esc(k)}"><td class="tk">${esc(k)}<small>${esc(A_.nombre || "")}</small></td><td>${fmt(d.precio, 2)}</td><td>${pcc(d.var_dia)}</td><td>${mx(d.n)}</td><td>${mx(d.l)}</td><td>${mx(d.e)}</td>
        <td>${pcc(dist(d.precio, nv.p))}</td><td>${pcc(dist(d.precio, va.compra))}</td><td>${pcc(dist(d.precio, va.vi))}</td><td class="txt">${ev ? `<span class="${dictClase(ev.r.dictamen)}">${esc(ev.r.dictamen)}</span> <span class="muted">${dmy(ev.fecha)}</span>` : '<span class="muted">—</span>'}</td><td class="tags">${tagsHTML(avisos(k))}</td></tr>`;
      }).join("");
      html += `</tbody></table>`;
    }
    html += `</div><p class="note">% RV = peso sobre la renta variable (base de los topes por posición y del peso objetivo); % total = peso sobre toda la cartera. Precios en dólares de la acción en EE.UU. o del ADR (las decisiones se toman con el precio internacional). «vs» = cuánto está el precio arriba (+) o abajo (−) de cada referencia. Datos: ${M ? "Yahoo al " + dmy((M.actualizado || "").slice(0, 10)) + "; " : ""}Cartera del Tablero al ${dmy((D.actualizado || "").slice(0, 10))}.</p></section>`;
    $("main").innerHTML = html;
    on(".seg button[data-v]", "click", e => { ls.set(LK.vista, e.currentTarget.dataset.v); render(); });
    $("atencion").addEventListener("toggle", e => ls.set("gestion.atencion", e.target.open ? "1" : "0"));
    on("tr.clic", "click", e => { location.hash = "#ficha/" + encodeURIComponent(e.currentTarget.dataset.k); });
    $("buscar").addEventListener("input", e => { const q = e.target.value.trim().toUpperCase(); document.querySelectorAll("#tbl tbody tr").forEach(tr => { tr.hidden = q && !tr.dataset.k.includes(q); }); });
    $("xInicio").onclick = () => xls("Gestion_Inicio", hojasTodo().slice(0, 2));
    $("pInicio").onclick = () => pdf("Gestion Inicio");
  }

  // ---- Ideas
  let IDEA_ED = null;
  function vIdeas(lista) {
    lista = LISTAS[lista] ? lista : (ls.get("gestion.ideas") || "idea");
    ls.set("gestion.ideas", lista);
    const L = LISTAS[lista], todas = G.ideas || [];
    const cnt = k => todas.filter(x => x.lista === k && x.estado === "Abierta").length;
    const ed = IDEA_ED && IDEA_ED.lista === lista ? IDEA_ED : { lista, fecha: hoy(), ticker: "", tipo: "Entrar", estado: "Abierta" };
    const keys = Array.from(new Set(Object.keys(G.activos).concat(Object.keys(C().pos)))).sort();
    const campo = ([c, lab, t]) => t === "tipo" ? `<label class="f">${lab}<select class="in" data-if="${c}">${TIPOS_IDEA.map(x => `<option ${x === ed.tipo ? "selected" : ""}>${x}</option>`).join("")}</select></label>`
      : t === "fecha" ? `<label class="f">${lab}<input class="in" type="date" data-if="${c}" value="${esc(ed[c] || "")}"></label>`
      : t === "num" ? `<label class="f">${lab}<input class="in n" data-if="${c}" value="${vin(ed[c])}"></label>`
      : t === "area" ? `<label class="f full">${lab}<textarea class="in" data-if="${c}">${esc(ed[c] || "")}</textarea></label>`
      : `<label class="f full">${lab}<input class="in" data-if="${c}" value="${esc(ed[c] || "")}"></label>`;
    let html = `<section class="card"><div class="row between"><h2>Ideas</h2><div class="row noprint"><button class="btn" id="iX">Excel</button><button class="btn" id="iP">PDF</button></div></div>
      <div class="seg noprint" role="group" aria-label="Lista">${Object.entries(LISTAS).map(([k, v]) => `<button type="button" data-il="${k}" aria-pressed="${k === lista}">${v.nombre} (${cnt(k)})</button>`).join("")}</div>
      <p class="note">${esc(L.ayuda)} Las fechas de aviso aparecen en Inicio («Requiere atención») y en Controles.</p>
      <details class="box noprint" ${IDEA_ED ? "open" : ""}><summary>${IDEA_ED && IDEA_ED.id ? "Editar idea" : "Nueva idea en " + esc(L.nombre)}</summary><div class="form" style="margin-top:10px">
        <label class="f">Fecha<input class="in" type="date" data-if="fecha" value="${esc(ed.fecha)}"></label>
        <label class="f">Ticker<input class="in" data-if="ticker" list="iKl" value="${esc(ed.ticker || "")}" autocapitalize="characters" placeholder="ej. CRM"><datalist id="iKl">${keys.map(x => `<option value="${esc(x)}">`).join("")}</datalist></label>
        ${L.campos.map(campo).join("")}
        <div class="full row"><button class="btn primary" id="iG">${IDEA_ED && IDEA_ED.id ? "Guardar cambios de la idea" : "Agregar"}</button>${IDEA_ED ? '<button class="btn" id="iC">Cancelar</button>' : ""}</div></div></details>`;
    const abiertas = todas.filter(x => x.lista === lista && x.estado === "Abierta").sort((a, b) => (a.aviso || "9999").localeCompare(b.aviso || "9999") || b.fecha.localeCompare(a.fecha));
    const cerradas = todas.filter(x => x.lista === lista && x.estado !== "Abierta").sort((a, b) => b.fecha.localeCompare(a.fecha));
    const item = x => {
      const d = x.ticker ? datos(x.ticker) : {};
      const venc = x.aviso && x.aviso < hoy() && x.estado === "Abierta";
      const enP = x.lista === "espera" && x.precio_entrada > 0 && d.precio > 0;
      return `<details class="box"><summary><span class="fe" style="font-family:var(--f-data);font-size:13px">${dmy(x.fecha)}</span> · <b>${esc(x.ticker || "—")}</b>${x.tipo ? ` <span class="tag i">${esc(x.tipo)}</span>` : ""} ${esc((x.titulo || "").slice(0, 110))}
        ${x.aviso ? ` <span class="tag ${venc ? "r" : "a"}">${venc ? "aviso vencido" : "aviso"} ${dmy(x.aviso)}</span>` : ""}${enP ? ` <span class="tag ${d.precio <= x.precio_entrada ? "v" : ""}">precio ${fmt(d.precio, 2)} / entrada ${fmt(x.precio_entrada, 2)} (${pcs(d.precio / x.precio_entrada - 1)})</span>` : ""}${x.estado !== "Abierta" ? ` <span class="tag">${esc(x.estado)}</span>` : ""}</summary>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">
          <dl class="dl">${L.campos.filter(([c]) => c !== "aviso" && c !== "tipo" && x[c] != null && x[c] !== "").map(([c, lab]) => `<dt>${esc(lab)}</dt><dd style="font-family:var(--f-body);white-space:pre-wrap">${c === "precio_entrada" ? usd(x[c], 2) : esc(x[c])}</dd>`).join("")}
          ${x.ticker && d.precio ? `<dt>Precio de hoy</dt><dd>${d.moneda === "USD" ? usd(d.precio, 2) : fmt(d.precio, 2)} · P/E NTM ${mx(d.n)}</dd>` : ""}</dl>
          ${(x.notas || []).length ? `<div><span class="note">Seguimiento de la idea</span><ul class="al" style="font-size:13.5px">${x.notas.map(n => `<li><span class="muted">${dmy(n.fecha)}</span> — ${esc(n.texto)}</li>`).join("")}</ul></div>` : ""}
          <div class="row noprint"><input class="in" type="date" value="${hoy()}" data-nf="${x.id}" style="width:140px" aria-label="Fecha de la nota"><input class="in" data-nt="${x.id}" placeholder="Agregar una nota: qué pasó, qué cambió" style="flex:1;min-width:200px"><button class="btn sm" data-na="${x.id}">Anotar</button></div>
          <div class="row noprint">${x.ticker ? `<a class="btn sm" href="#ficha/${encodeURIComponent(x.ticker)}">Ficha</a><a class="btn sm" href="#evaluar/${encodeURIComponent(x.ticker)}">Evaluar</a>` : ""}
            <button class="btn sm" data-ie="${x.id}">Editar</button>
            <label class="note">Estado <select class="in" data-ies="${x.id}">${ESTADOS_IDEA.map(e => `<option ${e === x.estado ? "selected" : ""}>${e}</option>`).join("")}</select></label>
            <label class="note">Pasar a <select class="in" data-iml="${x.id}"><option value="">—</option>${Object.entries(LISTAS).filter(([k]) => k !== x.lista).map(([k, v]) => `<option value="${k}">${v.nombre}</option>`).join("")}</select></label>
            <button class="btn sm danger" data-id="${x.id}">Borrar</button></div>
        </div></details>`;
    };
    html += `<div style="display:flex;flex-direction:column;gap:8px">${abiertas.length ? abiertas.map(item).join("") : '<p class="muted">No hay ideas abiertas en esta lista.</p>'}</div>`;
    if (cerradas.length) html += `<details class="box"><summary>Concretadas y descartadas (${cerradas.length})</summary><div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">${cerradas.map(item).join("")}</div></details>`;
    html += `</section>`;
    $("main").innerHTML = html;
    const busca = id => G.ideas.find(x => x.id === id);
    on("[data-il]", "click", e => { IDEA_ED = null; location.hash = "#ideas/" + e.currentTarget.dataset.il; });
    $("iG").onclick = () => {
      const v = {};
      document.querySelectorAll("[data-if]").forEach(i => { const c = i.dataset.if; v[c] = i.classList.contains("n") ? num(i.value) : i.value.trim(); });
      v.ticker = (v.ticker || "").toUpperCase();
      if (!v.titulo && !v.ticker) { banner("Poné al menos el ticker y la idea."); return; }
      if (IDEA_ED && IDEA_ED.id) { Object.assign(busca(IDEA_ED.id), v); }
      else G.ideas.push(Object.assign({ id: uid(), lista, estado: "Abierta", notas: [], alta: hoy() }, v));
      IDEA_ED = null; banner("Idea guardada.", true); cambio();
    };
    if ($("iC")) $("iC").onclick = () => { IDEA_ED = null; render(); };
    on("[data-ie]", "click", e => { IDEA_ED = Object.assign({}, busca(e.currentTarget.dataset.ie)); render(); window.scrollTo(0, 0); });
    on("[data-na]", "click", e => { const id = e.currentTarget.dataset.na, t = document.querySelector(`[data-nt="${id}"]`).value.trim(); if (!t) return; const x = busca(id); x.notas = x.notas || []; x.notas.push({ fecha: document.querySelector(`[data-nf="${id}"]`).value || hoy(), texto: t }); cambio(); });
    on("[data-ies]", "change", e => { const x = busca(e.currentTarget.dataset.ies); x.estado = e.currentTarget.value; x.notas = x.notas || []; x.notas.push({ fecha: hoy(), texto: "Estado: " + x.estado }); cambio(); });
    on("[data-iml]", "change", e => { const k = e.currentTarget.value; if (!k) return; const x = busca(e.currentTarget.dataset.iml); x.notas = x.notas || []; x.notas.push({ fecha: hoy(), texto: `Pasó de ${LISTAS[x.lista].nombre} a ${LISTAS[k].nombre}` }); x.lista = k; banner(`La idea pasó a ${esc(LISTAS[k].nombre)}. Completá los datos que pide esa lista con «Editar».`, true); cambio(); });
    on("[data-id]", "click", e => { if (!confirm("¿Borrar esta idea?")) return; G.ideas = G.ideas.filter(x => x.id !== e.currentTarget.dataset.id); cambio(); });
    $("iX").onclick = () => xls("Ideas", [hojasTodo().find(h => h.nombre === "Ideas")]);
    $("iP").onclick = () => { document.querySelectorAll("#main details").forEach(d => { d.open = true; }); pdf("Ideas " + L.nombre); };
  }

  // ---- Salidas (resumen de todos los planes)
  function filasSalidas() {
    const c = C();
    const keys = Array.from(new Set(Object.values(c.pos).filter(P => P.held).map(P => P.key).concat(Object.keys(G.activos).filter(k => salidaDe(k)))));
    return keys.map(k => {
      const P = c.pos[k], d = datos(k), sp = salidaDe(k), pr = sp ? proximaSalida(k, d) : null;
      const alc = sp ? (sp.escalones || []).map((e, i) => ({ e, i })).filter(x => x.e.estado === "alcanzado") : [];
      const foco = alc.length ? alc[0] : pr ? { e: pr.e, i: pr.i } : null;
      const av = foco && P && P.held ? aVender(k, foco.e.pct) : null;
      const ult = sp && (sp.historial || []).length ? sp.historial[sp.historial.length - 1] : null;
      return { k, P, d, sp, pr, alc, foco, av, ult, orden: !sp ? -9 : alc.length ? 9 : pr && pr.dist != null ? pr.dist : -5 };
    }).sort((a, b) => b.orden - a.orden || ((b.P && b.P.vU) || 0) - ((a.P && a.P.vU) || 0));
  }
  function vSalidas() {
    const fs = filasSalidas(), con = fs.filter(x => x.sp), sin = fs.filter(x => !x.sp);
    const chips = sp => (sp.escalones || []).map((e, i) => `<span class="tag ${e.estado === "alcanzado" ? "r" : e.estado === "ejecutado" ? "v" : e.estado === "descartado" ? "" : "i"}" title="${esc(e.nombre || "")}">${i + 1}.º ${fmt(e.pct || 0, 0)}% · ${esc(ESTADOS_SAL[e.estado || "pendiente"].toLowerCase())}</span>`).join(" ");
    const obj = (e, meds) => (meds || MULT).filter(([m]) => e[m] > 0).map(([m, lab]) => `${m === "p" ? "US$ " + fmt(e[m], 2) : lab + " " + fmt(e[m], 1)}`).join(" · ") || "—";
    let html = `<section class="card"><div class="row between"><div><h2>Salidas</h2><p class="note">Plan de salida de cada posición: el próximo escalón, cuánto falta para alcanzarlo y cuánto habría que vender. Arriba, los alcanzados; después, los más cercanos.</p></div>
      <div class="row noprint"><button class="btn" id="sX">Excel</button><button class="btn" id="sP">PDF</button></div></div>
      <div class="kpis">${kpi("Con plan", con.length, sin.length ? sin.length + " posiciones sin plan" : "todas con plan")}${kpi("Escalones alcanzados", con.reduce((n, x) => n + x.alc.length, 0), "esperan la venta o el descarte")}${kpi("A menos de 10%", con.filter(x => !x.alc.length && x.pr && x.pr.dist != null && x.pr.dist >= -0.10).length, "del próximo escalón")}</div>
      <div class="scroll sticky"><table class="t" id="tblSal"><thead><tr><th>Activo</th><th>% RV</th><th>Precio US$</th><th class="l">Escalón</th><th class="l">Objetivo (lo primero que llegue)</th><th>Distancia</th><th>Vender</th><th>≈ US$</th><th class="l">Escalones</th><th>Piso</th><th class="l">Último cambio</th></tr></thead><tbody>
      ${con.map(x => { const f = x.foco, e = f ? f.e : null; return `<tr class="clic" data-k="${esc(x.k)}"><td class="tk">${esc(x.k)}<small>${esc((x.P && x.P.nombre) || (G.activos[x.k] || {}).nombre || "")}</small></td><td>${x.P && x.P.held ? fmt(x.P.wr * 100, 2) + "%" : '<span class="muted">seguimiento</span>'}</td><td>${fmt(x.d.precio, 2)}</td>
        <td class="txt" style="white-space:nowrap">${e ? `${f.i + 1}.º${e.nombre ? " · " + esc(e.nombre) : ""}` : '<span class="muted">sin escalones pendientes</span>'}</td><td class="txt">${e ? esc(obj(e, x.d.meds)) : ""}</td>
        <td>${x.alc.length ? '<span class="tag r">alcanzado</span>' : x.pr && x.pr.dist != null ? dsal(x.pr.dist) + `<small class="muted" style="display:block">${esc(x.pr.med)}</small>` : '<span class="muted">—</span>'}</td>
        <td>${e && e.pct ? fmt(e.pct, 0) + "%" : '<span class="muted">falta %</span>'}</td><td>${x.av ? usd(x.av.usd, 0) : '<span class="muted">—</span>'}</td>
        <td class="tags" style="white-space:normal;min-width:230px;line-height:1.9">${chips(x.sp)}</td><td>${x.sp.caida && x.sp.caida.activa && x.sp.caida.p ? fmt(x.sp.caida.p, 2) + (x.d.precio > 0 && x.d.precio <= x.sp.caida.p ? ' <span class="tag r">perforado</span>' : "") : '<span class="muted">—</span>'}</td>
        <td class="txt">${x.ult ? `<span class="muted">${dmy(x.ult.fecha)}</span> ${esc(x.ult.texto.slice(0, 70))}${x.ult.texto.length > 70 ? "…" : ""}` : ""}</td></tr>`; }).join("") || `<tr><td colspan="11" class="txt muted">Todavía no hay planes de salida.</td></tr>`}
      </tbody></table></div></section>`;
    if (sin.length) html += `<section class="card"><h3>Posiciones sin plan de salida (${sin.length})</h3><p class="note">Abrí la ficha y cargá los escalones en «Plan de salida» (podés arrancar con la plantilla 33 / 33 / 100 %).</p>
      <div class="tags">${sin.map(x => `<a class="tag a" href="#ficha/${encodeURIComponent(x.k)}">${esc(x.k)} · ${fmt(x.P.wr * 100, 1)}% RV</a>`).join(" ")}</div></section>`;
    $("main").innerHTML = html;
    on("#tblSal tr.clic", "click", e => { location.hash = "#ficha/" + encodeURIComponent(e.currentTarget.dataset.k); });
    $("sX").onclick = () => xls("Salidas", [hojasTodo().find(h => h.nombre === "Salidas")]);
    $("sP").onclick = () => pdf("Salidas");
  }

  // ---- Ficha
  let SAL_TMP = null;   // plan de salida en edición (sin aplicar)
  const planEd = k => {
    if (SAL_TMP && SAL_TMP.k === k) return SAL_TMP.plan;
    const sp = (G.activos[k] || {}).salida;
    return JSON.parse(JSON.stringify(sp || { escalones: [], caida: { activa: false, p: null }, historial: [] }));
  };
  function vFicha(k) {
    if (SAL_TMP && SAL_TMP.k !== k) SAL_TMP = null;
    if (!k) { location.hash = "#inicio"; return; }
    const c = C(), P = c.pos[k], A_ = G.activos[k] || (G.activos[k] = { nombre: P ? P.nombre : "" });
    const d = datos(k), t = G.tesis[k] || {}, tz = tesisDe(k), nv = A_.niveles || {}, va = A_.valuador || {};
    const cat = P ? P.cat : (A_.categoria || "");
    const tp = P ? topesDe(k, P.cat) : null;
    let html = `<section class="card"><div class="row between"><div><div class="note"><a href="#inicio">← Inicio</a></div><h2>${esc(k)} <span class="muted" style="font-weight:600">${esc(A_.nombre || (P && P.nombre) || "")}</span></h2>
      <div class="row" style="margin-top:6px"><label class="note">Categoría <select class="in" id="fCat">${["", ...CATS].map(x => `<option ${x === cat ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <span class="note">Carril: ${esc(CARRIL[cat] || "—")}</span><span class="note">Tesis: ${tesisCel(k)}</span></div></div>
      <div class="row noprint"><a class="btn" href="#evaluar/${encodeURIComponent(k)}">Evaluar</a>${tz ? "" : `<a class="btn primary" href="#tesis/${encodeURIComponent(k)}">${t.borrador ? "Seguir la tesis" : "Escribir tesis"}</a>`}<button class="btn" id="fX">Excel</button><button class="btn" id="fP">PDF</button></div></div>
      <div>${tagsHTML(avisos(k))}</div></section>`;
    html += `<div class="grid2"><section class="card"><h3>Datos de hoy</h3><dl class="dl">
      <dt>Precio</dt><dd>${d.moneda === "USD" ? usd(d.precio, 2) : fmt(d.precio, 2) + " " + esc(d.moneda)} ${pcc(d.var_dia)} <span class="muted">${dmy(d.fecha)}</span></dd>
      <dt>P/E LTM · NTM</dt><dd>${mx(d.l)} · ${mx(d.n)}</dd><dt>EV/EBITDA LTM</dt><dd>${mx(d.e)}</dd><dt>P/B (precio / libros)</dt><dd>${mx(d.b)}</dd>
      <dt>Media de 200 ruedas</dt><dd>${fmt(d.ma200, 2)} <span class="muted">(precio ${pcs(d.dist)})</span></dd>
      <dt>Rango 52 semanas</dt><dd>${fmt(d.min52, 2)} – ${fmt(d.max52, 2)}</dd>
      <dt>Próximo balance</dt><dd>${dmy(d.prox_balance)}</dd></dl>
      <p class="note">Fuente: ${esc(d.fuente)}. La media de 200 ruedas es solo una referencia para el momento de un tramo.${(d.avisosF || []).length ? "<br>⚠ " + d.avisosF.map(esc).join(" · ") : ""}</p></section>`;
    if (P && P.held) {
      const ced = P.rows.find(r => r.tipo === "CEDEAR"), us = P.rows.find(r => r.tipo === "Acción EEUU");
      let ratio = (G.params.ratios_cedear || {})[k] || null, rFijo = !!ratio; if (!ratio && ced && ced.p.precio && d.precio && d.moneda === "USD") { const x = d.precio * D.dolar.ccl / ced.p.precio; ratio = x >= 1.5 ? Math.round(x) : Math.round(x * 10) / 10; }
      const eq = ced ? ced.q + (us && ratio ? us.q * ratio : 0) : null;
      const po = pesosObj()[k] || {};
      html += `<section class="card"><h3>Posición</h3><dl class="dl"><dt>Valor</dt><dd>${usd(P.vU)} (MEP)</dd><dt>Peso en la renta variable</dt><dd><b>${fmt(P.wr * 100, 2)}%</b>${tp ? ` <span class="muted">· compra hasta ${fmt(tp[0], 1)}% · recorte al pasar ${fmt(tp[1], 1)}%</span>` : ""}</dd>
        <dt>Peso en el total</dt><dd>${fmt(P.w * 100, 2)}%</dd>
        <dt>Peso objetivo (RV)</dt><dd><input class="in n noprint" id="fPO" style="width:80px" value="${po.manual ? vin(po.obj) : ""}" placeholder="${fmt(po.obj, 2)}"> % <span class="muted">${po.manual ? "cargado a mano" : "reparto igual de " + esc(GRUPOS.find(x => x[0] === po.grupo) ? GRUPOS.find(x => x[0] === po.grupo)[1] : "") + " (" + fmt(G.params.aa.cat_obj[po.grupo] || 0, 1) + "%)"} · banda ${fmt(po.lo, 2)}% – ${fmt(po.hi, 2)}%</span></dd></dl>${barra(P.wr * 100, tp)}
        <table class="t"><thead><tr><th>Instrumento</th>${BROKERS.map(b => `<th>${b}</th>`).join("")}<th>Total</th></tr></thead><tbody>${P.rows.filter(r => r.q).map(r => `<tr><td class="txt">${esc(r.a.ticker)} <span class="muted">${esc(r.tipo)}</span></td>${BROKERS.map(b => `<td>${qf(+r.qb[b] || 0)}</td>`).join("")}<td>${qf(r.q)}</td></tr>`).join("")}</tbody></table>
        ${eq != null && us && us.q ? `<p class="note">Todo junto equivale a <b>${qf(Math.round(eq))} CEDEARs</b> (${rFijo ? "relación " + fmt(ratio, ratio < 1.5 ? 1 : 0) + " CEDEARs por acción, fijada en Parámetros" : "relación aproximada ≈" + fmt(ratio, ratio < 1.5 ? 1 : 0) + " CEDEARs por acción, calculada con precio, CEDEAR y CCL; se puede fijar en Parámetros"}).</p>` : ""}</section>`;
    }
    html += `</div>`;
    // niveles y valuador
    const sel = medsSel(k), meds = d.meds;
    html += `<section class="card"><div class="row between"><h3>Medidas que uso para ${esc(k)}</h3></div>
      <div class="row" style="gap:18px;flex-wrap:wrap"><span class="note">Precio: siempre.</span>${MULT.slice(1).map(([m, lab]) => `<label class="note" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" data-med="${m}" ${sel.includes(m) ? "checked" : ""}> ${lab}</label>`).join("")}</div>
      <p class="note">Las medidas tildadas se muestran en los niveles de compra, el plan de salida y la tesis, y son las únicas que disparan avisos. Si destildás una, los valores que tenía cargados se guardan igual por si la volvés a usar. En bancos, prestamistas y aseguradoras conviene P/B en lugar de EV/EBITDA.</p></section>`;
    html += `<section class="card"><div class="row between"><h3>Niveles de compra y Valuador</h3><button class="btn sm noprint" id="fGuardarNiv">Aplicar cambios</button></div><div class="scroll"><table class="t"><thead><tr><th>Medida</th><th>Actual</th><th>Nivel de compra</th><th>vs nivel</th></tr></thead><tbody>
      ${meds.map(([m, lab]) => `<tr><td class="txt">${lab}</td><td>${m === "p" ? fmt(d.p, 2) : mx(d[m])}</td><td><input class="in n" data-niv="${m}" value="${vin(nv[m])}" aria-label="Nivel ${lab}"></td><td>${pcc(dist(d[m], nv[m]))}</td></tr>`).join("")}
      <tr><td class="txt">Valor intrínseco (Valuador)</td><td>${fmt(d.precio, 2)}</td><td><input class="in n" id="fVI" value="${vin(va.vi)}" aria-label="Valor intrínseco"></td><td>${pcc(dist(d.precio, va.vi))}</td></tr>
      <tr><td class="txt">Valor compra (Valuador)</td><td>${fmt(d.precio, 2)}</td><td><input class="in n" id="fVC" value="${vin(va.compra)}" aria-label="Valor compra"></td><td>${pcc(dist(d.precio, va.compra))}</td></tr>
      </tbody></table></div><p class="note">Niveles: ${nv.fecha ? "fijados al " + dmy(nv.fecha) + (nv.origen ? " (" + esc(nv.origen) + ")" : "") : "sin fijar"}. Valuador: ${va.fecha ? dmy(va.fecha) : "sin fecha"}. Se puede usar coma decimal.</p></section>`;
    // plan de salida
    {
      const plan = planEd(k), refP = tz && tz.original.entrada && tz.original.entrada.p > 0 ? tz.original.entrada.p : nv.p;
      const filaEsc = (e, i) => {
        const est = e.estado || "pendiente", ds = distEsc(e, d), av = P && P.held ? aVender(k, e.pct) : null;
        const fEst = est === "alcanzado" && e.alcanzado ? dmy(e.alcanzado.fecha) + " · " + (e.alcanzado.por || []).join(", ") : est === "ejecutado" && e.ejecutado ? dmy(e.ejecutado.fecha) : est === "descartado" && e.descartado ? dmy(e.descartado.fecha) + " · " + (e.descartado.motivo || "") : "";
        let barraS = "";
        if (refP > 0 && e.p > 0 && d.precio > 0 && e.p > refP) { const av_ = Math.max(0, Math.min(1, (d.precio - refP) / (e.p - refP))); barraS = `<div class="pbar" title="Avance del precio desde ${fmt(refP, 2)} hasta ${fmt(e.p, 2)}"><div class="fi${av_ >= 1 ? " r" : ""}" style="width:${av_ * 100}%"></div></div>`; }
        return `<tr><td><input class="in" data-sn="${i}" value="${esc(e.nombre || "")}" placeholder="${i + 1}.º escalón" style="min-width:120px"></td>
          ${meds.map(([m]) => `<td><input class="in n" data-sv="${i}" data-m="${m}" value="${vin(e[m])}" style="width:72px"></td>`).join("")}
          <td><input class="in n" data-sp="${i}" value="${vin(e.pct)}" style="width:58px"></td>
          <td>${av ? usd(av.usd, 0) + `<small class="muted" style="display:block;white-space:normal;max-width:190px">${esc(av.txt)}</small>` : '<span class="muted">—</span>'}</td>
          <td>${est === "pendiente" ? (ds ? dsal(ds.x) + `<small class="muted" style="display:block">${esc(medLab(ds.m))}</small>` : '<span class="muted">—</span>') + barraS : '<span class="muted">—</span>'}</td>
          <td class="txt"><select class="in" data-se="${i}">${Object.entries(ESTADOS_SAL).map(([v, l]) => `<option value="${v}" ${v === est ? "selected" : ""}>${l}</option>`).join("")}</select>${fEst ? `<small class="muted" style="display:block">${esc(fEst)}</small>` : ""}</td>
          <td class="noprint"><button class="btn sm" data-sdel="${i}" title="Quitar escalón">✕</button></td></tr>`;
      };
      const hist = (plan.historial || []).slice().reverse();
      html += `<section class="card" id="secSalida"><div class="row between"><h3>Plan de salida</h3><div class="row noprint"><button class="btn sm" id="sAdd">Agregar escalón</button><button class="btn sm" id="sPlant">Plantilla 33 / 33 / 100 %</button><button class="btn sm primary" id="sGuardar">Aplicar cambios</button></div></div>
        <p class="note">Cada escalón se dispara con <b>la primera medida que llegue</b> a su objetivo (dejá vacías las que no uses). El % se aplica sobre la posición que tengas en ese momento. Una vez alcanzado, el aviso queda fijo hasta que registres la venta o lo descartes, aunque el precio vuelva a bajar.</p>
        <div class="scroll"><table class="t"><thead><tr><th class="l">Escalón</th>${meds.map(([, lab]) => `<th>${lab} ≥</th>`).join("")}<th>Vender %</th><th>≈ A vender</th><th>Distancia</th><th class="l">Estado</th><th class="noprint"></th></tr></thead><tbody>
          <tr><td class="txt muted">Hoy</td>${meds.map(([m]) => `<td class="muted">${m === "p" ? fmt(d.p, 2) : mx(d[m])}</td>`).join("")}<td></td><td class="muted">${P && P.held ? usd(P.vU, 0) : ""}</td><td></td><td></td><td class="noprint"></td></tr>
          ${(plan.escalones || []).map(filaEsc).join("") || `<tr><td colspan="${meds.length + 6}" class="txt muted">Todavía sin escalones. Tocá «Agregar escalón» o «Plantilla».</td></tr>`}
        </tbody></table></div>
        <div class="form"><label class="f">Salida por caída (piso)<select class="in" id="sCA"><option value="0">Desactivada</option><option value="1" ${plan.caida && plan.caida.activa ? "selected" : ""}>Activada</option></select></label>
          <label class="f">Precio piso (US$)<input class="in n" id="sCP" value="${vin(plan.caida && plan.caida.p)}"></label>
          <p class="note full">El piso no vende solo: si el precio lo perfora, avisa para revisar la tesis (el reglamento no usa el análisis técnico como disparador).${refP > 0 ? ` La barra de avance va desde ${tz && tz.original.entrada && tz.original.entrada.p > 0 ? "el precio de entrada de la tesis" : "el nivel de compra"} (${fmt(refP, 2)}) hasta el precio objetivo.` : ""}</p></div>
        ${hist.length ? `<details class="box"><summary>Historial de cambios (${hist.length})</summary><ul style="margin:8px 0 0;padding-left:18px">${hist.map(x => `<li><b>${dmy(x.fecha)}</b> — ${esc(x.texto)}</li>`).join("")}</ul></details>` : ""}
        ${SAL_TMP && SAL_TMP.k === k ? '<p class="note warn">Hay cambios en el plan sin aplicar.</p>' : ""}</section>`;
    }
    // tesis
    if (tz) {
      const o = tz.original;
      html += `<section class="card"><div class="row between"><h3>Tesis ${o.tipo === "mantenimiento" ? "de mantenimiento" : "de entrada"} — ${dmy(o.fecha)} <span class="note">(congelada)</span></h3><span><span class="dot ${tz.color}"></span>${COLORES[tz.color]}</span></div>
        <p style="white-space:pre-wrap">${esc(o.porque)}</p>
        ${(o.condiciones || []).length ? `<div class="scroll"><table class="t"><thead><tr><th>Tipo</th><th class="l">Indicador</th><th class="l">Esperado</th><th class="l">Ruptura</th></tr></thead><tbody>${o.condiciones.map(x => `<tr><td class="txt">${esc(x.tipo)}</td><td class="txt">${esc(x.indicador)}</td><td class="txt">${esc(x.esperado)}</td><td class="txt">${esc(x.ruptura)}</td></tr>`).join("")}</tbody></table></div>` : ""}
        <div class="scroll"><table class="t"><thead><tr><th>Medida</th><th>Entrada</th><th>Venta base (orig.)</th><th>Venta opt. (orig.)</th><th>Base vigente</th><th>Opt. vigente</th><th>Actual</th><th>vs base vigente</th></tr></thead><tbody>
        ${meds.map(([m, lab]) => `<tr><td class="txt">${lab}</td><td>${fmt(o.entrada[m], m === "p" ? 2 : 1)}</td><td>${fmt(o.base[m], m === "p" ? 2 : 1)}</td><td>${fmt(o.opt[m], m === "p" ? 2 : 1)}</td><td>${fmt(tz.vigente.base[m], m === "p" ? 2 : 1)}</td><td>${fmt(tz.vigente.opt[m], m === "p" ? 2 : 1)}</td><td>${fmt(d[m], m === "p" ? 2 : 1)}</td><td>${pcc(dist(d[m], tz.vigente.base[m]))}</td></tr>`).join("")}
        </tbody></table></div>
        <dl class="dl"><dt>Escenarios a 5 años</dt><dd>${o.escenarios ? `VI ${fmt(o.escenarios.vi.pes, 2)} / ${fmt(o.escenarios.vi.base, 2)} / ${fmt(o.escenarios.vi.opt, 2)} · precio 5a ${fmt(o.escenarios.p5.pes, 2)} / ${fmt(o.escenarios.p5.base, 2)} / ${fmt(o.escenarios.p5.opt, 2)}` : "—"}</dd>
        <dt>Tamaño objetivo · tramos</dt><dd>${fmt(o.tamano, 1)}% · ${esc(o.tramos)}${tz.primer_tramo ? ' <span class="tag a">segundo tramo pendiente</span>' : ""}</dd><dt>Siguiente tramo</dt><dd style="font-family:var(--f-body)">${esc(o.siguiente || "—")}</dd></dl></section>`;
      // revisiones
      html += `<section class="card"><h3>Revisiones</h3>${(tz.revisiones || []).length ? `<div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th class="l">Color</th><th class="l">Revisión</th><th>Obj. base</th><th>Obj. opt.</th></tr></thead><tbody>${tz.revisiones.slice().reverse().map(r => `<tr><td>${dmy(r.fecha)}</td><td class="txt"><span class="dot ${r.color}"></span>${COLORES[r.color]}</td><td class="txt" style="min-width:240px;white-space:pre-wrap">${esc(r.texto)}</td><td>${fmt(r.base.p, 2)}</td><td>${fmt(r.opt.p, 2)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Todavía sin revisiones.</p>'}
        <details class="box noprint"><summary>Registrar una revisión (trimestral o por un hecho relevante)</summary><div class="form" style="margin-top:10px">
          <label class="f">Fecha<input class="in" type="date" id="rF" value="${hoy()}"></label>
          <label class="f">Color de la tesis<select class="in" id="rC">${Object.entries(COLORES).map(([v, l]) => `<option value="${v}" ${v === tz.color ? "selected" : ""}>${l}</option>`).join("")}</select></label>
          <label class="f">¿Segundo tramo pendiente?<select class="in" id="rT"><option value="0">No</option><option value="1" ${tz.primer_tramo ? "selected" : ""}>Sí</option></select></label>
          <label class="f full">Qué pasó, cómo vienen las condiciones de la tesis, guidance<textarea class="in" id="rX"></textarea></label>
          <p class="note full">Los objetivos de venta se cambian en el <a href="#ficha/${encodeURIComponent(k)}" onclick="setTimeout(()=>document.getElementById('secSalida').scrollIntoView(),50)">Plan de salida</a>; la revisión guarda los que estén vigentes.</p>
          <div class="full row"><button class="btn primary" id="rG">Agregar revisión</button><span class="note">Si había un control trimestral pendiente de este activo, queda marcado como hecho con esta fecha.</span></div></div></details></section>`;
    } else if (t.borrador) html += `<section class="card"><h3>Tesis en borrador</h3><p>Hay una tesis empezada sin confirmar. <a href="#tesis/${encodeURIComponent(k)}">Seguirla</a>.</p></section>`;
    const idsK = (G.ideas || []).filter(x => x.ticker === k);
    if (idsK.length) html += `<section class="card"><h3>Ideas</h3><div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th class="l">Lista</th><th class="l">Idea</th><th class="l">Estado</th><th>Aviso</th></tr></thead><tbody>${idsK.sort((a, b) => b.fecha.localeCompare(a.fecha)).map(x => `<tr class="clic" data-ir="${x.lista}"><td>${dmy(x.fecha)}</td><td class="txt">${esc(LISTAS[x.lista].corto)}${x.tipo ? " · " + esc(x.tipo) : ""}</td><td class="txt" style="min-width:220px">${esc(x.titulo)}</td><td class="txt">${esc(x.estado)}</td><td>${dmy(x.aviso)}</td></tr>`).join("")}</tbody></table></div></section>`;
    // evaluaciones y movimientos
    const evs = G.evaluaciones.filter(e => e.key === k).sort((a, b) => b.fecha.localeCompare(a.fecha));
    html += `<div class="grid2"><section class="card"><h3>Evaluaciones</h3>${evs.length ? `<div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th>Precio</th><th>Margen base</th><th>CAGR base</th><th>Rel. base</th><th>Precio que cumple todo</th><th class="l">Dictamen</th></tr></thead><tbody>${evs.map(e => `<tr><td>${dmy(e.fecha)}</td><td>${fmt(e.precio, 2)}</td><td>${pc(e.r.margen.base)}</td><td>${pc(e.r.cagr.base)}</td><td>${e.r.sinPerdida ? "sin pérdida" : fmt(e.r.rel_base, 2) + "x"}</td><td>${fmt(e.r.p_todo, 2)}</td><td class="txt ${dictClase(e.r.dictamen)}">${esc(e.r.dictamen)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Sin evaluaciones.</p>'}</section>`;
    const mv = G.movimientos.filter(m => m.key === k).sort((a, b) => b.fecha.localeCompare(a.fecha));
    html += `<section class="card"><h3>Movimientos</h3>${mv.length ? `<div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th class="l">Instrumento</th><th class="l">Broker</th><th class="l">Tipo</th><th>Cantidad</th><th>Precio</th><th class="l">Motivo</th></tr></thead><tbody>${mv.map(m => `<tr><td>${dmy(m.fecha)}</td><td class="txt">${esc(m.aid)}</td><td class="txt">${esc(m.broker)}</td><td class="txt">${esc(m.tipo)}</td><td>${qf(m.cantidad)}</td><td>${fmt(m.precio, 2)} <span class="muted">${esc(m.moneda || "")}</span></td><td class="txt">${esc(m.motivo)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Sin movimientos.</p>'}<a class="btn sm noprint" href="#movimientos/${encodeURIComponent(k)}" style="align-self:flex-start">Registrar movimiento</a></section></div>`;
    $("main").innerHTML = html;
    on("[data-ir]", "click", e => { location.hash = "#ideas/" + e.currentTarget.dataset.ir; });
    $("fCat").onchange = e => { A_.categoria = e.target.value || undefined; cambio(); };
    if ($("fPO")) $("fPO").onchange = e => { const v = num(e.target.value); if (v == null) delete A_.peso_obj; else A_.peso_obj = v; cambio(); };
    on("[data-med]", "change", () => {
      if (document.querySelector("[data-sv]")) leerPlan();   // no perder lo que se esté editando en el plan de salida
      const nuevo = MULT.slice(1).map(([m]) => m).filter(m => { const i = document.querySelector(`[data-med="${m}"]`); return i && i.checked; });
      A_.medidas = nuevo;
      if (A_.salida) (A_.salida.historial = A_.salida.historial || []).push({ fecha: hoy(), texto: "Medidas que se usan: precio" + nuevo.map(m => ", " + medLab(m)).join("") });
      if (SAL_TMP && SAL_TMP.k === k && A_.salida) SAL_TMP.plan.historial = A_.salida.historial.slice();
      cambio();
    });
    $("fGuardarNiv").onclick = () => {
      const n2 = Object.assign({}, nv); let camb = false;
      document.querySelectorAll("[data-niv]").forEach(i => { const v = num(i.value); if (v !== (nv[i.dataset.niv] == null ? null : nv[i.dataset.niv])) { n2[i.dataset.niv] = v; camb = true; } });
      if (camb) { n2.fecha = hoy(); n2.origen = "Alejandro"; A_.niveles = n2; }
      const vi = num($("fVI").value), vc = num($("fVC").value);
      if (vi !== (va.vi == null ? null : va.vi) || vc !== (va.compra == null ? null : va.compra)) { A_.valuador = { vi, compra: vc, fecha: hoy() }; camb = true; }
      if (camb) cambio(); else banner("No hubo cambios en niveles ni en el Valuador.", true);
    };
    // plan de salida: edición
    function leerPlan() {
      const plan = planEd(k);
      document.querySelectorAll("[data-sn]").forEach(i => { const e = plan.escalones[+i.dataset.sn]; if (e) e.nombre = i.value.trim(); });
      document.querySelectorAll("[data-sv]").forEach(i => { const e = plan.escalones[+i.dataset.sv]; if (e) e[i.dataset.m] = num(i.value); });
      document.querySelectorAll("[data-sp]").forEach(i => { const e = plan.escalones[+i.dataset.sp]; if (e) e.pct = num(i.value); });
      document.querySelectorAll("[data-se]").forEach(i => { const e = plan.escalones[+i.dataset.se]; if (e) e._estado = i.value; });
      plan.caida = { activa: $("sCA").value === "1", p: num($("sCP").value) };
      SAL_TMP = { k, plan };
      return plan;
    }
    const verPlan = () => { render(); const el = $("secSalida"); if (el) el.scrollIntoView({ block: "start" }); };
    $("sAdd").onclick = () => { const pl = leerPlan(); pl.escalones.push({ id: uid(), nombre: "", estado: "pendiente" }); verPlan(); };
    $("sPlant").onclick = () => {
      const pl = leerPlan(), noms = ["Objetivo base", "Optimista", "Salida total"], pcts = [33, 33, 100];
      for (let i = 0; i < 3; i++) { if (!pl.escalones[i]) pl.escalones.push({ id: uid(), nombre: noms[i], estado: "pendiente" }); if (!pl.escalones[i].nombre) pl.escalones[i].nombre = noms[i]; pl.escalones[i].pct = pcts[i]; }
      verPlan();
    };
    on("[data-sdel]", "click", e => { const pl = leerPlan(); pl.escalones.splice(+e.currentTarget.dataset.sdel, 1); verPlan(); });
    $("sGuardar").onclick = () => {
      const pl = leerPlan(), viejo = (A_.salida || { escalones: [], caida: {} }), cambios = [];
      const fv = v => v == null ? "—" : fmt(v, 2);
      for (const e of pl.escalones) if (e.pct != null && (e.pct <= 0 || e.pct > 100)) { banner("El % a vender tiene que estar entre 1 y 100."); return; }
      pl.escalones.forEach((e, i) => {
        const o = (viejo.escalones || []).find(x => x.id === e.id), nom = `${i + 1}.º escalón${e.nombre ? " (" + e.nombre + ")" : ""}`;
        const dif = [];
        if (!o) dif.push("nuevo: " + MULT.filter(([m]) => e[m] > 0).map(([m, lab]) => `${lab} ${fv(e[m])}`).concat(e.pct ? [`vender ${fv(e.pct)}%`] : []).join(", "));
        else {
          if ((o.nombre || "") !== (e.nombre || "")) dif.push(`nombre «${o.nombre || ""}» → «${e.nombre || ""}»`);
          MULT.forEach(([m, lab]) => { if ((o[m] || null) !== (e[m] || null)) dif.push(`${lab} ${fv(o[m])} → ${fv(e[m])}`); });
          if ((o.pct || null) !== (e.pct || null)) dif.push(`% ${fv(o.pct)} → ${fv(e.pct)}`);
        }
        const valoresCamb = o && MULT.some(([m]) => (o[m] || null) !== (e[m] || null));
        const est0 = e.estado || "pendiente", est1 = e._estado || est0;
        delete e._estado;
        if (est1 !== est0) {
          if (est1 === "descartado") { const mot = prompt(`Motivo para descartar el ${nom}:`, ""); if (mot === null) { e.estado = est0; } else { e.estado = "descartado"; e.descartado = { fecha: hoy(), motivo: mot.trim() }; dif.push("descartado: " + mot.trim()); } }
          else if (est1 === "ejecutado") { e.estado = "ejecutado"; e.ejecutado = { fecha: hoy(), nota: "marcado a mano" }; dif.push("marcado como ejecutado"); }
          else if (est1 === "pendiente") { e.estado = "pendiente"; delete e.alcanzado; delete e.ejecutado; delete e.descartado; dif.push("vuelto a pendiente"); }
          else { e.estado = est1; if (est1 === "alcanzado" && !e.alcanzado) e.alcanzado = { fecha: hoy(), por: ["a mano"], precio: d.precio }; dif.push(ESTADOS_SAL[est1].toLowerCase()); }
        } else if (valoresCamb && est0 === "alcanzado") { e.estado = "pendiente"; delete e.alcanzado; dif.push("objetivos cambiados: vuelve a pendiente"); }
        if (!e.id) e.id = uid();
        if (dif.length) cambios.push(`${nom}: ${dif.join("; ")}`);
      });
      (viejo.escalones || []).forEach(o => { if (!pl.escalones.some(e => e.id === o.id)) cambios.push(`Se quitó el escalón «${o.nombre || "sin nombre"}»`); });
      const c0 = viejo.caida || {}, c1 = pl.caida || {};
      if (!!c0.activa !== !!c1.activa || (c0.p || null) !== (c1.p || null)) cambios.push(`Piso: ${c1.activa ? "activado en " + fv(c1.p) : "desactivado"}`);
      if (!cambios.length) { SAL_TMP = null; banner("No hubo cambios en el plan de salida.", true); render(); return; }
      pl.historial = (viejo.historial || []).concat(cambios.map(t => ({ fecha: hoy(), texto: t })));
      A_.salida = pl; SAL_TMP = null;
      // Los objetivos vigentes de la tesis siguen al plan (1.º escalón = base, 2.º = optimista)
      if (tz) { const ex = i => { const e = pl.escalones[i] || {}; const o = {}; MULT.forEach(([m]) => { o[m] = e[m] || null; }); return o; }; tz.vigente = { base: ex(0), opt: ex(1) }; }
      banner("Plan de salida actualizado. Acordate de «Guardar cambios».", true); cambio();
    };
    if (tz) $("rG").onclick = () => {
      const tx = $("rX").value.trim(); if (!tx) { banner("Escribí qué pasó en la revisión."); return; }
      const base = Object.assign({}, tz.vigente.base), opt = Object.assign({}, tz.vigente.opt);
      const f = $("rF").value || hoy();
      tz.revisiones = tz.revisiones || []; tz.revisiones.push({ fecha: f, color: $("rC").value, texto: tx, base, opt });
      tz.color = $("rC").value; tz.vigente = { base, opt }; tz.primer_tramo = $("rT").value === "1";
      tareas().filter(x => x.ticker === k && x.tipo === "Trimestral" && !x.hecho && x.fecha <= addD(f, 30)).forEach(x => { G.controles[x.id] = Object.assign(G.controles[x.id] || {}, { hecho: f, nota: "Revisión registrada en la ficha" }); });
      cambio();
    };
    $("fX").onclick = () => {
      const filas = [["Dato", "Valor"], ["Activo", k], ["Nombre", A_.nombre || ""], ["Categoría", cat], ["Precio", xn(d.precio)], ["P/E LTM", xn(d.l)], ["P/E NTM", xn(d.n)], ["EV/EBITDA", xn(d.e)], ["P/B", xn(d.b)], ["Media 200", xn(d.ma200)], ["Próximo balance", d.prox_balance || ""]];
      if (P && P.held) { const o = pesosObj()[k] || {}; filas.push(["Valor US$", xn(P.vU)], ["% renta variable", xn(P.wr, "0.00%")], ["% total", xn(P.w, "0.00%")], ["Peso objetivo (RV)", xn(o.obj / 100, "0.00%")]); }
      MULT.forEach(([m, lab]) => filas.push(["Nivel " + lab, xn(nv[m])]));
      filas.push(["Valor intrínseco", xn(va.vi)], ["Valor compra", xn(va.compra)]);
      const hh = [{ nombre: "Ficha", filas }];
      if (tz) {
        const o = tz.original;
        hh.push({ nombre: "Tesis", filas: [["Campo", "Valor"], ["Tipo", o.tipo], ["Fecha", o.fecha], ["Color", COLORES[tz.color]], ["Por qué / qué espero", o.porque], ["Tamaño objetivo", xn(o.tamano / 100, "0.0%")], ["Tramos", o.tramos], ["Siguiente tramo", o.siguiente || ""]].concat((o.condiciones || []).map(x => ["Condición " + x.tipo, `${x.indicador}: ${x.esperado} (ruptura ${x.ruptura})`])) });
        hh.push({ nombre: "Objetivos", filas: [["Medida", "Entrada", "Base orig.", "Opt. orig.", "Base vigente", "Opt. vigente", "Actual"]].concat(MULT.map(([m, lab]) => [lab, xn(o.entrada[m]), xn(o.base[m]), xn(o.opt[m]), xn(tz.vigente.base[m]), xn(tz.vigente.opt[m]), xn(d[m])])) });
        hh.push({ nombre: "Revisiones", filas: [["Fecha", "Color", "Texto", "Obj. base", "Obj. opt."]].concat((tz.revisiones || []).map(r => [r.fecha, COLORES[r.color], r.texto, xn(r.base.p), xn(r.opt.p)])) });
      }
      const spx = A_.salida;
      if (spx) {
        hh.push({ nombre: "Plan de salida", filas: [["Escalón", "Nombre", ...MULT.map(([, lab]) => lab + " ≥"), "Vender %", "Estado", "Fecha estado", "Detalle"]].concat((spx.escalones || []).map((e, i) => [i + 1, e.nombre || "", ...MULT.map(([m]) => xn(e[m])), xn(e.pct), ESTADOS_SAL[e.estado || "pendiente"], (e.alcanzado || e.ejecutado || e.descartado || {}).fecha || "", e.estado === "alcanzado" && e.alcanzado ? (e.alcanzado.por || []).join(", ") : e.estado === "descartado" && e.descartado ? e.descartado.motivo || "" : ""]))
          .concat([[], ["Piso (salida por caída)", spx.caida && spx.caida.activa ? "Activado" : "Desactivado", xn(spx.caida && spx.caida.p)]]) });
        hh.push({ nombre: "Historial salida", filas: [["Fecha", "Cambio"]].concat((spx.historial || []).map(x => [x.fecha, x.texto])) });
      }
      hh.push({ nombre: "Evaluaciones", filas: [["Fecha", "Precio", "Margen base", "CAGR base", "Rel. base", "Rel. opt.", "Precio máx. TIR", "Precio cumple todo", "Dictamen"]].concat(evs.map(e => [e.fecha, xn(e.precio), xn(e.r.margen.base, "0.0%"), xn(e.r.cagr.base, "0.0%"), e.r.sinPerdida ? "sin pérdida" : xn(e.r.rel_base), e.r.sinPerdida ? "sin pérdida" : xn(e.r.rel_opt), xn(e.r.pmax_tir), xn(e.r.p_todo), e.r.dictamen])) });
      hh.push({ nombre: "Movimientos", filas: [["Fecha", "Instrumento", "Broker", "Tipo", "Cantidad", "Precio", "Moneda", "Motivo"]].concat(mv.map(m => [m.fecha, m.aid, m.broker, m.tipo, xn(m.cantidad), xn(m.precio), m.moneda, m.motivo])) });
      xls("Ficha_" + k, hh);
    };
    $("fP").onclick = () => pdf("Ficha " + k);
  }

  // ---- Evaluar entrada
  let EV = null;
  function vEvaluar(k0) {
    const c = C();
    if (!EV || (k0 && EV.key !== k0)) {
      const k = k0 || "", P = c.pos[k], A_ = G.activos[k] || {}, d = k ? datos(k) : {}, le = k ? ultimaEval(k) : null;
      const cat = (P && P.cat) || A_.categoria || "";
      EV = { key: k, fecha: hoy(), categoria: cat, carril: CARRIL[cat] && CARRIL[cat] !== "—" ? CARRIL[cat] : "Calidad", precio: d.precio || null, tir: le ? le.tir : G.params.umbrales.tir_exigida, div: le ? le.div : null,
        vi: le ? Object.assign({}, le.vi) : { pes: null, base: A_.valuador ? A_.valuador.vi : null, opt: null }, p5: le ? Object.assign({}, le.p5) : { pes: null, base: null, opt: null },
        mult: { p: d.precio || null, l: d.l || null, n: d.n || null, e: d.e || null, b: d.b || null }, nota: "", descartar: false };
    }
    const keys = Array.from(new Set(Object.keys(G.activos).concat(Object.keys(c.pos)))).sort();
    const nHeld = Object.values(c.pos).filter(P => P.held).length, maxP = G.params.globales.posiciones, esNueva = EV.key && !(c.pos[EV.key] && c.pos[EV.key].held);
    let html = `<section class="card"><div class="row between"><h2>Evaluar entrada</h2><span class="note">Pilar 1 del reglamento. Los resultados se calculan mientras cargás.</span></div>
      ${esNueva && nHeld >= maxP ? `<p class="banner" style="display:block">Ya tenés ${nHeld} posiciones de renta variable (máximo ${maxP}). Si entrás en ${esc(EV.key)} serían ${nHeld + 1}: no se bloquea, pero conviene cerrar o consolidar otra.</p>` : ""}
      <div class="form">
        <label class="f">Activo (ticker)<input class="in" id="eK" list="eKl" value="${esc(EV.key)}" placeholder="ej. ADBE" autocapitalize="characters"><datalist id="eKl">${keys.map(x => `<option value="${esc(x)}">`).join("")}</datalist></label>
        <label class="f">Fecha<input class="in" type="date" id="eF" value="${EV.fecha}"></label>
        <label class="f">Categoría<select class="in" id="eCat">${["", ...CATS].map(x => `<option ${x === EV.categoria ? "selected" : ""}>${x}</option>`).join("")}</select></label>
        <label class="f">Carril<select class="in" id="eCar">${["Calidad", "Oportunidad"].map(x => `<option ${x === EV.carril ? "selected" : ""}>${x}</option>`).join("")}</select></label>
        <label class="f">Precio de hoy (US$)<input class="in n" data-e="precio" value="${vin(EV.precio)}"></label>
        <label class="f">TIR exigida (%)<input class="in n" data-e="tir" value="${vin(EV.tir)}"></label>
        <label class="f">Dividendos + recompras (% anual, opcional)<input class="in n" data-e="div" value="${vin(EV.div)}"></label>
      </div>
      <div class="scroll"><table class="t"><thead><tr><th></th><th>Pesimista</th><th>Base</th><th>Optimista</th></tr></thead><tbody>
        <tr><td class="txt">Valor intrínseco hoy (US$)</td>${["pes", "base", "opt"].map(s => `<td><input class="in n" data-vi="${s}" value="${vin(EV.vi[s])}"></td>`).join("")}</tr>
        <tr><td class="txt">Precio estimado a 5 años (US$)</td>${["pes", "base", "opt"].map(s => `<td><input class="in n" data-p5="${s}" value="${vin(EV.p5[s])}"></td>`).join("")}</tr>
      </tbody></table></div>
      <div class="form">${MULT.slice(1).map(([m, lab]) => `<label class="f">${lab} de entrada<input class="in n" data-mu="${m}" value="${vin(EV.mult[m])}"></label>`).join("")}
        <label class="f full">Nota (métodos de valuación usados, fuentes)<input class="in" id="eN" value="${esc(EV.nota)}"></label></div>
      <div id="eRes"></div>
      <div class="row noprint"><button class="btn" id="eGuardar">Guardar evaluación</button><button class="btn primary" id="eTesis">Guardar y escribir tesis</button><label class="note"><input type="checkbox" id="eDesc" ${EV.descartar ? "checked" : ""}> Descartar (no califica por calidad o riesgo)</label><button class="btn" id="eNueva">Nueva evaluación</button><button class="btn" id="eP">PDF</button></div>
    </section>`;
    const evs = G.evaluaciones.slice().sort((a, b) => (b.fecha + b.id).localeCompare(a.fecha + a.id));
    html += `<section class="card"><div class="row between"><h3>Evaluaciones guardadas (${evs.length})</h3><button class="btn sm noprint" id="eX">Excel</button></div>${evs.length ? `<div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th>Activo</th><th>Precio</th><th>Margen base</th><th>CAGR base</th><th>Rel. base</th><th>Rel. opt.</th><th>Precio máx. (TIR)</th><th>Cumple todo hasta</th><th class="l">Dictamen</th><th></th></tr></thead><tbody>
      ${evs.map(e => `<tr><td>${dmy(e.fecha)}</td><td class="tk"><a href="#ficha/${encodeURIComponent(e.key)}">${esc(e.key)}</a></td><td>${fmt(e.precio, 2)}</td><td>${pc(e.r.margen.base)}</td><td>${pc(e.r.cagr.base)}</td><td>${e.r.sinPerdida ? "sin pérdida" : fmt(e.r.rel_base, 2) + "x"}</td><td>${e.r.sinPerdida ? "sin pérdida" : fmt(e.r.rel_opt, 2) + "x"}</td><td>${fmt(e.r.pmax_tir, 2)}</td><td>${fmt(e.r.p_todo, 2)}</td><td class="txt ${dictClase(e.r.dictamen)}">${esc(e.r.dictamen)}</td><td class="noprint"><button class="btn sm" data-del="${e.id}">Borrar</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Todavía no hay evaluaciones.</p>'}</section>`;
    $("main").innerHTML = html;
    const leer = () => {
      EV.key = $("eK").value.trim().toUpperCase(); EV.fecha = $("eF").value || hoy(); EV.categoria = $("eCat").value; EV.carril = $("eCar").value; EV.nota = $("eN").value; EV.descartar = $("eDesc").checked;
      document.querySelectorAll("[data-e]").forEach(i => { EV[i.dataset.e] = num(i.value); });
      document.querySelectorAll("[data-vi]").forEach(i => { EV.vi[i.dataset.vi] = num(i.value); });
      document.querySelectorAll("[data-p5]").forEach(i => { EV.p5[i.dataset.p5] = num(i.value); });
      document.querySelectorAll("[data-mu]").forEach(i => { EV.mult[i.dataset.mu] = num(i.value); });
      EV.mult.p = EV.precio;
    };
    const mostrar = () => {
      leer();
      const r = evalCalc(EV), U_ = G.params.umbrales, cal = EV.carril !== "Oportunidad";
      const chk = (b, t) => `<li class="${b ? "ok" : "no"}">${b ? "✓" : "✗"} ${t}</li>`;
      $("eRes").innerHTML = `<div class="grid2"><div class="scroll"><table class="t"><thead><tr><th></th><th>Pesimista</th><th>Base</th><th>Optimista</th></tr></thead><tbody>
        <tr><td class="txt">Margen de seguridad</td><td>${pcc(r.margen.pes)}</td><td>${pcc(r.margen.base)}</td><td>${pcc(r.margen.opt)}</td></tr>
        <tr><td class="txt">CAGR a 5 años${EV.div ? " (con dividendos)" : ""}</td><td>${pcc(r.cagr.pes)}</td><td>${pcc(r.cagr.base)}</td><td>${pcc(r.cagr.opt)}</td></tr>
        <tr><td class="txt">Relación acierto / error</td><td>—</td><td>${r.rel_base == null ? "—" : r.sinPerdida ? "sin pérdida" : fmt(r.rel_base, 2) + "x"}</td><td>${r.rel_opt == null ? "—" : r.sinPerdida ? "sin pérdida" : fmt(r.rel_opt, 2) + "x"}</td></tr>
        </tbody></table></div>
        <div class="card" style="border:0;padding:0"><div><span class="dict ${dictClase(r.dictamen)}">${esc(r.dictamen)}</span></div>
        <ul class="al" style="list-style:none;padding-left:0">${chk(r.ok.margen, `Margen base ${pc(r.margen.base)} (${cal ? `≥ ${U_.margen_calidad}%, o ≥ ${U_.margen_calidad_flex}% si el CAGR base supera la TIR en ${U_.flex_puntos} puntos` : `≥ ${U_.margen_oportunidad}%`})`)}
        ${chk(r.ok.cagr, `CAGR base ${pc(r.cagr.base)} (≥ TIR exigida ${fmt(r.tir * 100, 1)}%)`)}
        ${chk(r.ok.rel_base, `Base / pesimista ${r.sinPerdida ? "sin pérdida" : fmt(r.rel_base, 2) + "x"} (≥ ${fmt(U_.rel_base, 1)}x)`)}
        ${chk(r.ok.rel_opt, `Optimista / pesimista ${r.sinPerdida ? "sin pérdida" : fmt(r.rel_opt, 2) + "x"} (≥ ${fmt(U_.rel_opt, 1)}x)`)}</ul>
        <dl class="dl"><dt>Precio máximo de compra (TIR)</dt><dd>${usd(r.pmax_tir, 2)}</dd><dt>Precio que cumple todos los umbrales</dt><dd>${usd(r.p_todo, 2)}</dd>
        <dt>Tramos</dt><dd style="font-family:var(--f-body)">${r.dictamen === "Aprobada" ? "Se puede entrar en 1 tramo" : r.dictamen === "Aprobada en tramos" ? "2 tramos (50/50 o 60/40)" : "—"}</dd></dl></div></div>`;
    };
    document.querySelectorAll("#main input, #main select").forEach(i => i.addEventListener("input", mostrar));
    $("eK").addEventListener("change", () => { const k = $("eK").value.trim().toUpperCase(); if (k && k !== EV.key) { EV = null; vEvaluar(k); } });
    $("eCat").addEventListener("change", () => { const cr = CARRIL[$("eCat").value]; if (cr && cr !== "—") $("eCar").value = cr; mostrar(); });
    mostrar();
    const guardarEv = () => {
      leer();
      if (!EV.key) { banner("Falta el ticker."); return null; }
      const r = evalCalc(EV);
      if (r.dictamen === "Faltan datos") { banner("Faltan datos: precio, los tres valores intrínsecos y el precio base a 5 años."); return null; }
      const e = JSON.parse(JSON.stringify(EV)); e.id = uid(); e.r = r; delete e.r.tir;
      e.r.rel_base = r.sinPerdida ? null : r.rel_base; e.r.rel_opt = r.sinPerdida ? null : r.rel_opt;
      G.evaluaciones.push(e);
      const A_ = G.activos[EV.key] || (G.activos[EV.key] = {});
      if (EV.categoria) A_.categoria = EV.categoria;
      if (!A_.nombre && C().pos[EV.key]) A_.nombre = C().pos[EV.key].nombre;
      return e;
    };
    $("eGuardar").onclick = () => { const e = guardarEv(); if (e) { banner(`Evaluación de ${esc(e.key)} guardada: <b>${esc(e.r.dictamen)}</b>.`, true); cambio(); } };
    $("eTesis").onclick = () => { const e = guardarEv(); if (e) { cambio(false); location.hash = "#tesis/" + encodeURIComponent(e.key); } };
    $("eNueva").onclick = () => { EV = null; location.hash = "#evaluar"; vEvaluar(null); };
    $("eP").onclick = () => pdf("Evaluacion " + (EV.key || ""));
    $("eX").onclick = () => xls("Evaluaciones", [hojasTodo()[2]]);
    on("[data-del]", "click", e => { if (!confirm("¿Borrar esta evaluación?")) return; G.evaluaciones = G.evaluaciones.filter(x => x.id !== e.currentTarget.dataset.del); cambio(); });
  }

  // ---- Tesis (escribir / confirmar)
  function vTesis(k) {
    if (!k) { location.hash = "#inicio"; return; }
    if (tesisDe(k)) { location.hash = "#ficha/" + encodeURIComponent(k); return; }
    const c = C(), P = c.pos[k], d = datos(k), le = ultimaEval(k);
    const T = G.tesis[k] || (G.tesis[k] = {});
    const held = P && P.held;
    const b = T.borrador || {
      tipo: held && !le ? "mantenimiento" : "entrada", fecha: hoy(), porque: "", condiciones: [{ tipo: "Calidad", indicador: "", esperado: "", ruptura: "" }, { tipo: "Crecimiento", indicador: "", esperado: "", ruptura: "" }],
      entrada: { p: d.precio || (le && le.precio) || null, l: d.l || (le && le.mult && le.mult.l) || null, n: d.n || (le && le.mult && le.mult.n) || null, e: d.e || (le && le.mult && le.mult.e) || null, b: d.b || (le && le.mult && le.mult.b) || null }, base: {}, opt: {}, tamano: P && topesDe(k, P.cat) ? topesDe(k, P.cat)[0] : null, tramos: le && le.r.dictamen === "Aprobada" ? "1 tramo" : "2 tramos (50/50)", siguiente: "",
      escenarios: le ? { vi: le.vi, p5: le.p5, eval: le.id, dictamen: le.r.dictamen } : null
    };
    if (!b.base.p && le) {
      b.base.p = le.vi.base; b.opt.p = le.vi.opt;
      ["l", "n", "e", "b"].forEach(m => { if (b.entrada[m] > 0 && b.entrada.p > 0) { b.base[m] = Math.round(b.entrada[m] * b.base.p / b.entrada.p * 10) / 10; b.opt[m] = Math.round(b.entrada[m] * b.opt.p / b.entrada.p * 10) / 10; } });
    }
    const condRow = (x, i) => `<tr class="cond"><td><select class="in" data-c="tipo" data-i="${i}">${TIPOS_COND.map(t => `<option ${t === x.tipo ? "selected" : ""}>${t}</option>`).join("")}</select></td><td><input class="in" data-c="indicador" data-i="${i}" value="${esc(x.indicador)}" placeholder="ej. Margen operativo"></td><td><input class="in" data-c="esperado" data-i="${i}" value="${esc(x.esperado)}" placeholder="ej. ≥ 30%"></td><td><input class="in" data-c="ruptura" data-i="${i}" value="${esc(x.ruptura)}" placeholder="ej. < 25% dos trimestres"></td><td><button class="btn sm danger" data-cdel="${i}" type="button">✕</button></td></tr>`;
    let html = `<section class="card"><div class="note"><a href="#ficha/${encodeURIComponent(k)}">← Ficha de ${esc(k)}</a></div><h2>Tesis de ${esc(k)}</h2>
      <p class="note">Se escribe antes de comprar (o, en Saldo inicio, con el precio de hoy). Al confirmarla queda congelada: los cambios posteriores se registran como revisiones.</p>
      ${b.escenarios ? `<p class="note">Basada en la evaluación del ${dmy((G.evaluaciones.find(e => e.id === b.escenarios.eval) || {}).fecha)}: ${esc(b.escenarios.dictamen)}.</p>` : (held ? "" : '<p class="banner">No hay una evaluación de este activo. Conviene <a href="#evaluar/' + encodeURIComponent(k) + '">evaluarlo</a> antes.</p>')}
      <div class="form"><label class="f">Tipo<select class="in" id="tTipo"><option value="entrada" ${b.tipo === "entrada" ? "selected" : ""}>Tesis de entrada</option><option value="mantenimiento" ${b.tipo === "mantenimiento" ? "selected" : ""}>Tesis de mantenimiento (Saldo inicio)</option></select></label>
        <label class="f">Fecha<input class="in" type="date" id="tF" value="${b.fecha}"></label>
        <label class="f">Tamaño objetivo (% cartera)<input class="in n" id="tTam" value="${vin(b.tamano)}"></label>
        <label class="f">Tramos<select class="in" id="tTr">${["1 tramo", "2 tramos (50/50)", "2 tramos (60/40)", "3 tramos"].map(x => `<option ${x === b.tramos ? "selected" : ""}>${x}</option>`).join("")}</select></label>
        <label class="f full">Por qué entro y qué espero (3 a 5 líneas)<textarea class="in" id="tPq">${esc(b.porque)}</textarea></label>
        <label class="f full">Qué dispara el siguiente tramo (retroceso a un precio, o confirmación en el próximo balance)<input class="in" id="tSig" value="${esc(b.siguiente)}"></label></div>
      <h3>Condiciones prioritarias</h3><div class="scroll"><table class="t"><thead><tr><th>Tipo</th><th class="l">Indicador</th><th class="l">Valor esperado</th><th class="l">Ruptura</th><th></th></tr></thead><tbody id="tCond">${b.condiciones.map(condRow).join("")}</tbody></table></div>
      <div><button class="btn sm" id="tAdd" type="button">+ Condición</button></div>
      <h3>Entrada y objetivos de venta</h3><p class="note">Venta base y optimista = precio y múltiplos a los que, con lo que sabés hoy, la acción estaría sobrevaluada. La alerta salta con lo que llegue primero.</p>
      <div class="scroll"><table class="t"><thead><tr><th>Medida</th><th>Entrada</th><th>Venta base</th><th>Venta optimista</th></tr></thead><tbody>
        ${d.meds.map(([m, lab]) => `<tr><td class="txt">${lab}</td><td><input class="in n" data-te="${m}" value="${vin(b.entrada[m])}"></td><td><input class="in n" data-tb="${m}" value="${vin(b.base[m])}"></td><td><input class="in n" data-to="${m}" value="${vin(b.opt[m])}"></td></tr>`).join("")}
      </tbody></table></div>
      <div class="row"><button class="btn" id="tBorr">Guardar borrador</button><button class="btn primary" id="tConf">Confirmar y congelar</button><a class="btn" href="#ficha/${encodeURIComponent(k)}">Volver</a></div></section>`;
    $("main").innerHTML = html;
    const leer = () => {
      b.tipo = $("tTipo").value; b.fecha = $("tF").value || hoy(); b.tamano = num($("tTam").value); b.tramos = $("tTr").value; b.porque = $("tPq").value.trim(); b.siguiente = $("tSig").value.trim();
      document.querySelectorAll("[data-c]").forEach(i => { b.condiciones[+i.dataset.i][i.dataset.c] = i.value.trim(); });
      document.querySelectorAll("[data-te]").forEach(i => { b.entrada[i.dataset.te] = num(i.value); });
      document.querySelectorAll("[data-tb]").forEach(i => { b.base[i.dataset.tb] = num(i.value); });
      document.querySelectorAll("[data-to]").forEach(i => { b.opt[i.dataset.to] = num(i.value); });
    };
    $("tAdd").onclick = () => { leer(); b.condiciones.push({ tipo: "Otro", indicador: "", esperado: "", ruptura: "" }); T.borrador = b; vTesis(k); };
    on("[data-cdel]", "click", e => { leer(); b.condiciones.splice(+e.currentTarget.dataset.cdel, 1); T.borrador = b; vTesis(k); });
    $("tBorr").onclick = () => { leer(); T.borrador = b; banner("Borrador guardado.", true); cambio(false); };
    $("tConf").onclick = () => {
      leer();
      const falt = [];
      if (!b.porque) falt.push("por qué entro"); if (!b.condiciones.some(x => x.indicador && x.ruptura)) falt.push("al menos una condición con ruptura");
      if (!(b.base.p > 0) && !(b.base.n > 0)) falt.push("objetivo de venta base"); if (!(b.entrada.p > 0)) falt.push("precio de entrada");
      if (falt.length) { banner("Para confirmar falta: " + falt.join(", ") + "."); return; }
      if (!confirm("Al confirmar, la tesis queda congelada. ¿Seguimos?")) return;
      b.condiciones = b.condiciones.filter(x => x.indicador);
      G.tesis[k] = { original: b, vigente: { base: Object.assign({}, b.base), opt: Object.assign({}, b.opt) }, color: "verde", revisiones: [], primer_tramo: /2 tramos|3 tramos/.test(b.tramos) && b.tipo === "entrada" };
      planDesdeTesis(k);
      cambio(false); location.hash = "#ficha/" + encodeURIComponent(k);
    };
  }

  // ---- Movimientos
  function vMovs(kf) {
    const c = C();
    const conc = [];
    const sum = {};
    G.movimientos.forEach(m => { const s = sum[m.aid] || (sum[m.aid] = {}); s[m.broker] = (s[m.broker] || 0) + (m.tipo === "Venta" ? -1 : 1) * (+m.cantidad || 0); });
    CFG.activos.forEach(a => BROKERS.forEach(b => { const q = +((U.cant[a.id] || {})[b]) || 0, s = (sum[a.id] || {})[b] || 0; if (Math.abs(q - s) > 1e-6) conc.push({ a, b, q, s, dif: q - s }); }));
    const ids = CFG.activos.slice().sort((x, y) => x.ticker.localeCompare(y.ticker));
    const pre = kf ? ids.find(a => ACC.has(a.tipo) && posKey(a) === kf) : null;
    let html = `<section class="card"><h2>Registrar movimiento</h2><div class="form">
      <label class="f">Fecha<input class="in" type="date" id="mF" value="${hoy()}"></label>
      <label class="f">Instrumento<select class="in" id="mA">${ids.map(a => `<option value="${esc(a.id)}" ${pre && pre.id === a.id ? "selected" : ""}>${esc(a.ticker)} · ${esc(a.tipo)}</option>`).join("")}</select></label>
      <label class="f">Broker<select class="in" id="mB">${BROKERS.map(b => `<option>${b}</option>`).join("")}</select></label>
      <label class="f">Tipo<select class="in" id="mT"><option>Compra</option><option>Venta</option></select></label>
      <label class="f">Cantidad<input class="in n" id="mQ"></label>
      <label class="f">Precio (moneda del instrumento)<input class="in n" id="mP"></label>
      <label class="f">Motivo<select class="in" id="mM">${MOTIVOS.map(x => `<option>${x}</option>`).join("")}</select></label>
      <label class="f full">Nota<input class="in" id="mN" placeholder="ej. primer tramo; recorte a 10%"></label></div>
      <div class="row"><button class="btn primary" id="mG">Registrar</button><span class="note">Acordate de actualizar también la cantidad en la Cartera del Tablero.</span></div></section>`;
    html += `<section class="card"><h3>Conciliación con la Cartera</h3>${conc.length ? `<p class="note">Estas cantidades de la Cartera no coinciden con la suma de los movimientos registrados. Registrá el movimiento que falta o corregí la Cartera.</p><div class="scroll"><table class="t"><thead><tr><th>Instrumento</th><th class="l">Broker</th><th>Cartera</th><th>Movimientos</th><th>Diferencia</th><th></th></tr></thead><tbody>${conc.map((x, i) => `<tr><td class="txt">${esc(x.a.ticker)} <span class="muted">${esc(x.a.tipo)}</span></td><td class="txt">${x.b}</td><td>${qf(x.q)}</td><td>${qf(x.s)}</td><td class="${x.dif > 0 ? "up" : "down"}">${x.dif > 0 ? "+" : ""}${qf(x.dif)}</td><td><button class="btn sm" data-conc="${i}">Cargar en el formulario</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="ok">✓ La Cartera coincide con los movimientos registrados.</p>'}</section>`;
    const movs = G.movimientos.filter(m => !kf || m.key === kf).sort((a, b) => (b.fecha + b.id).localeCompare(a.fecha + a.id));
    html += `<section class="card"><div class="row between"><h3>Movimientos ${kf ? "de " + esc(kf) : ""} (${movs.length})</h3><div class="row noprint">${kf ? '<a class="btn sm" href="#movimientos">Ver todos</a>' : ""}<button class="btn sm" id="mX">Excel</button><button class="btn sm" id="mPdf">PDF</button></div></div>
      <div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th class="l">Activo</th><th class="l">Instrumento</th><th class="l">Broker</th><th class="l">Tipo</th><th>Cantidad</th><th>Precio</th><th class="l">Motivo</th><th class="l">Nota</th><th></th></tr></thead><tbody>
      ${movs.map(m => `<tr><td>${dmy(m.fecha)}</td><td class="tk"><a href="#ficha/${encodeURIComponent(m.key)}">${esc(m.key)}</a></td><td class="txt">${esc(m.aid)}</td><td class="txt">${esc(m.broker)}</td><td class="txt">${esc(m.tipo)}</td><td>${qf(m.cantidad)}</td><td>${fmt(m.precio, 2)} <span class="muted">${esc(m.moneda || "")}</span></td><td class="txt">${esc(m.motivo)}</td><td class="txt">${esc(m.nota || "")}</td><td class="noprint">${m.tipo === "Saldo inicio" ? "" : `<button class="btn sm" data-mdel="${m.id}">Borrar</button>`}</td></tr>`).join("")}</tbody></table></div></section>`;
    $("main").innerHTML = html;
    $("mG").onclick = () => {
      const a = CFG.activos.find(x => x.id === $("mA").value), q = num($("mQ").value);
      if (!(q > 0)) { banner("Falta la cantidad."); return; }
      const mov = { id: uid(), fecha: $("mF").value || hoy(), broker: $("mB").value, aid: a.id, key: ACC.has(a.tipo) ? posKey(a) : a.ticker, tipo: $("mT").value, cantidad: q, precio: num($("mP").value), moneda: a.moneda, motivo: $("mM").value, nota: $("mN").value.trim() };
      G.movimientos.push(mov);
      let extra = "";
      const sp = mov.tipo === "Venta" && mov.motivo === "Toma de ganancia por valuación" ? salidaDe(mov.key) : null;
      const esc_ = sp ? (sp.escalones || []).find(e => e.estado === "alcanzado") : null;
      if (esc_) {
        esc_.estado = "ejecutado"; esc_.ejecutado = { fecha: mov.fecha, mov: mov.id, nota: `${qf(q)} ${a.ticker} en ${mov.broker}` };
        sp.historial = (sp.historial || []).concat([{ fecha: mov.fecha, texto: `Escalón «${esc_.nombre || "sin nombre"}» ejecutado con la venta de ${qf(q)} ${a.ticker} en ${mov.broker}` }]);
        extra = ` El escalón «${esc(esc_.nombre || "sin nombre")}» del plan de salida quedó como ejecutado (si vendiste en varios brokers, el resto registralo igual: el escalón ya está marcado).`;
      }
      banner("Movimiento registrado." + extra, true); cambio();
    };
    on("[data-conc]", "click", e => { const x = conc[+e.currentTarget.dataset.conc]; $("mA").value = x.a.id; $("mB").value = x.b; $("mT").value = x.dif > 0 ? "Compra" : "Venta"; $("mQ").value = vin(Math.abs(x.dif)); $("mP").value = vin((D.precios[x.a.id] || {}).precio); $("mQ").focus(); });
    on("[data-mdel]", "click", e => { if (!confirm("¿Borrar este movimiento?")) return; G.movimientos = G.movimientos.filter(m => m.id !== e.currentTarget.dataset.mdel); cambio(); });
    $("mX").onclick = () => xls("Movimientos", [hojasTodo()[5]]);
    $("mPdf").onclick = () => pdf("Movimientos");
  }

  // ---- Asignación
  function vAsig() {
    const A = asignacion(), gl = G.params.globales, aa = G.params.aa, c = C(), po = pesosObj();
    const pct = (v, d = 2) => fmt(v, d) + "%";
    const estCel = r => {
      const e = r.st.e, base = ok(r.st.base) ? ` <span class="muted">(al inicio: ${r.cuenta ? fmt(r.st.base, 0) : "+" + fmt(r.st.base, 1) + " pp"})</span>` : "";
      if (e === "ok") return `<span class="ok">${r.compra && r.actual > r.compra ? '<span class="warn">Entre topes: no ampliar</span>' : r.tipo === "banda" ? "En banda" : "Cumple"}</span>`;
      if (e === "plan") return `<span class="tag p">A reacomodar al ${dmy(aa.plan_fecha)}</span>${base}`;
      if (e === "aviso") return `<span class="warn">${fmt(r.actual - r.tope, 0)} de más (máximo ${fmt(r.tope, 0)}): solo aviso, no limita</span>`;
      if (r.aviso && e === "empeoro") return `<span class="no">${fmt(r.actual - r.tope, 0)} de más: subió desde el inicio (${fmt(r.tope + r.st.base, 0)})</span>`;
      if (e === "empeoro") return `<span class="no">Empeoró</span>${base}`;
      if (e === "estancado") return `<span class="warn">Sin avance en 6 meses</span>${base}`;
      if (e === "plazo") return `<span class="warn">Vence el plazo</span>${base}`;
      return `<span class="no">${r.st.vencido ? "No cumple (venció el plan)" : "No cumple"}</span>`;
    };
    const exTag = r => r.exc ? ' <span class="tag i">excepción</span>' : "";
    const brecha = (r, baseU) => { if (!ok(r.obj)) return ["—", "—"]; const pp = r.obj - r.actual; return [`<span class="${pp > 0.05 ? "up" : pp < -0.05 ? "down" : ""}">${pp > 0 ? "+" : ""}${fmt(pp, 1)} pp</span>`, `${pp > 0 ? "+" : pp < 0 ? "−" : ""}${usd(Math.abs(pp) / 100 * baseU)}`]; };
    const filaLim = r => `<tr><td class="txt">${esc(r.nombre)}${exTag(r)}</td><td>${r.cuenta ? r.actual : pct(r.actual)}${r.compra ? barra(r.actual, [r.compra, r.tope]) : ""}</td><td>${r.cuenta ? r.tope : (r.max ? "≤ " : "≥ ") + fmt(r.tope, 1) + "%"}${r.compra ? ` <span class="muted">(compra ${fmt(r.compra, 1)}%)</span>` : ""}${r.meta ? ` <span class="muted">(meta ${fmt(r.meta, 0)}%)</span>` : ""}</td><td class="txt">${estCel(r)}</td></tr>`;
    const tablaLim = rs => rs.length ? `<div class="scroll"><table class="t"><thead><tr><th>Límite</th><th>Actual</th><th>Tope</th><th class="l">Estado</th></tr></thead><tbody>${rs.sort((x, y) => (x.ok - y.ok) || (y.actual - x.actual)).map(filaLim).join("")}</tbody></table></div>` : "";
    const R = g => A.reglas.filter(r => r.grupo === g);
    const plan = A.reglas.filter(r => !r.ok && r.st.e !== "no").concat(A.reglas.filter(r => !r.ok && r.st.e === "no"));
    let html = `<div class="kpis">${kpi("Reglas cumplidas", pc(A.pctReglas, 0), A.cumplidas + " de " + A.total)}${kpi("Plan al " + dmy(aa.plan_fecha), A.nPlan + " a reacomodar", A.nAlerta ? `<span class="warn">${A.nAlerta} con alerta</span>` : "sin alertas")}${kpi("Renta variable", fmt(c.total ? c.rvU / c.total * 100 : 0, 1) + "%", "objetivo " + fmt(aa.clases.rv[0], 0) + "% · " + usd(c.rvU))}${kpi("Liquidez", fmt(A.liq, 1) + "%", "mínimo " + fmt(aa.clases.liq[1], 0) + "%")}${kpi("Posiciones RV", A.pos.length + " / " + gl.posiciones, "")}</div>
      <section class="card"><div class="row between"><div><h2>Asset allocation</h2><p class="note">Reglamento v${esc(aa.version)}: clases sobre el total, posiciones y categorías sobre la renta variable, renta fija sobre la renta fija. Señales, no órdenes.</p></div><div class="row noprint"><button class="btn" id="aFoto">Guardar foto de cumplimiento</button><button class="btn" id="aX">Excel</button><button class="btn" id="aP">PDF</button></div></div>
      <h3>1. Clases de activos <span class="muted" style="font-weight:500">— sobre el total (${usd(c.total)})</span></h3><div class="scroll"><table class="t"><thead><tr><th>Clase</th><th>Objetivo</th><th>Banda</th><th>Actual</th><th>Brecha</th><th>En US$</th><th class="l">Estado</th></tr></thead><tbody>
      ${R("Clase").map(r => { const [bp, bu] = brecha(r, c.total); return `<tr><td class="txt">${esc(r.nombre)}</td><td>${pct(r.obj, 0)}</td><td>${fmt(r.lo, 0)} – ${fmt(r.hi, 0)}%</td><td><b>${pct(r.actual, 1)}</b></td><td>${bp}</td><td>${bu}</td><td class="txt">${estCel(r)}</td></tr>`; }).join("")}</tbody></table></div>
      <h3>2. Renta variable por categoría <span class="muted" style="font-weight:500">— sobre la renta variable (${usd(c.rvU)})</span></h3><div class="scroll"><table class="t"><thead><tr><th>Categoría</th><th>Posiciones</th><th>Objetivo</th><th>Banda</th><th>Actual</th><th>Brecha</th><th>En US$</th><th class="l">Estado</th></tr></thead><tbody>
      ${R("Categoría").map(r => { const [bp, bu] = brecha(r, c.rvU); return `<tr><td class="txt">${esc(r.nombre)}</td><td>${r.n}</td><td>${pct(r.obj, 1)}</td><td>${fmt(r.lo, 1)} – ${fmt(r.hi, 1)}%</td><td><b>${pct(r.actual, 1)}</b></td><td>${bp}</td><td>${bu}</td><td class="txt">${estCel(r)}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="note">Brecha positiva = falta para llegar al objetivo; negativa = sobra. En US$, sobre el valor de hoy de la base.</p>
      <h3>3. Renta variable por posición <span class="muted" style="font-weight:500">— sobre la renta variable</span></h3><div class="scroll sticky"><table class="t" id="tblPos"><thead><tr><th>Activo</th><th title="Peso sobre la renta variable">% RV</th><th>% total</th><th>Objetivo</th><th>Banda</th><th>Tope compra / recorte</th><th>Al objetivo</th><th class="l">Señal</th></tr></thead><tbody>
      ${R("Posición").sort((x, y) => y.actual - x.actual).map(r => { const P = c.pos[r.key], o = po[r.key] || {}, falta = (o.obj - r.actual) / 100 * c.rvU, tz = tesisDe(r.key);
        let sen;
        if (!r.ok) sen = estCel(r);
        else if (r.actual > r.compra) sen = '<span class="warn">No sumar (sobre tope de compra)</span>';
        else if (r.actual > o.hi) sen = '<span class="muted">No sumar (sobre su objetivo)</span>';
        else if (r.actual < o.lo) sen = tz && tz.color !== "verde" ? '<span class="muted">Debajo del objetivo (tesis ' + COLORES[tz.color].toLowerCase() + ')</span>' : '<span class="up">Ampliar (debajo de su objetivo)</span>';
        else sen = '<span class="ok">Mantener</span>';
        return `<tr class="clic" data-k="${esc(r.key)}"><td class="tk">${esc(r.key)}<small>${esc(P ? P.cat || "" : "")}</small></td><td><b>${pct(r.actual)}</b>${barra(r.actual, [r.compra, r.tope])}</td><td class="muted">${pct(r.tot)}</td><td>${pct(o.obj)}${o.manual ? ' <span class="muted" title="cargado a mano">✎</span>' : ""}</td><td>${fmt(o.lo, 1)} – ${fmt(o.hi, 1)}%</td><td>${fmt(r.compra, 1)} / ${fmt(r.tope, 1)}%</td><td>${falta > 0 ? '<span class="up">+' + usd(falta) + "</span>" : '<span class="down">−' + usd(-falta) + "</span>"}</td><td class="txt">${sen}${exTag(r)}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="note">Peso objetivo: el de la categoría repartido en partes iguales, salvo los cargados a mano en la ficha (✎). Banda: ±${fmt(aa.banda_rel, 0)}% del objetivo, mínimo ±${fmt(aa.banda_min, 1)} punto. «Al objetivo» = cuánto falta (+) o sobra (−) para llegar al peso objetivo.</p>
      <h3>Sectores, tesis temáticas y China <span class="muted" style="font-weight:500">— sobre la renta variable</span></h3>${tablaLim(R("Sector").concat(R("Tesis temática"), R("RV otros")))}
      <h3>4. Renta fija <span class="muted" style="font-weight:500">— sobre la renta fija (${usd(A.rfU)})</span></h3>${tablaLim(R("Renta fija").concat(R("Emisor de ON")))}
      <h3>5. Globales <span class="muted" style="font-weight:500">— sobre el total de la cartera</span></h3>${tablaLim(R("Global").concat(R("Emisor argentino")))}
      <p class="note">Valores en dólares MEP. Un activo en dos categorías toma el tope más bajo. La liquidez suma efectivo y los FCI marcados en Parámetros; el resto de los FCI cuenta como renta fija y, si es argentino, para el tope de Argentina.</p></section>`;
    html += `<section class="card"><h2>Plan de reacomodamiento al ${dmy(aa.plan_fecha)}</h2><p class="note">Lo que ya estaba fuera de los límites al empezar el plan (${dmy((aa.plan_base || {}).fecha)}) se corrige de a poco, sin urgencia, en las revisiones trimestrales. Pasa a alerta solo si empeora, si no avanza en 6 meses o si falta menos de un trimestre para el plazo.</p>
      ${plan.length ? `<div class="scroll"><table class="t"><thead><tr><th>Límite</th><th class="l">Base</th><th>Al inicio</th><th>Hoy</th><th>Límite / banda</th><th class="l">Estado</th></tr></thead><tbody>${plan.map(r => { const ini = ok(r.st.base) ? (r.cuenta ? fmt(r.st.base, 0) + " de más" : "+" + fmt(r.st.base, 1) + " pp") : "—", hoyD = desvio(r); return `<tr><td class="txt">${esc(r.grupo === "Posición" ? "Posición " + r.key : r.nombre)}</td><td class="txt">${BASES[r.base]}</td><td>${ini}</td><td>${r.cuenta ? r.actual + " (" + fmt(hoyD, 0) + " de más)" : pct(r.actual, 1) + ` <span class="muted">(+${fmt(hoyD, 1)} pp)</span>`}</td><td>${r.tipo === "banda" ? fmt(r.lo, 1) + " – " + fmt(r.hi, 1) + "%" : r.cuenta ? "≤ " + r.tope : (r.max ? "≤ " : "≥ ") + fmt(r.tope, 1) + "%"}</td><td class="txt">${estCel(r)}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="muted">Todo dentro de los límites.</p>'}</section>`;
    html += `<section class="card"><h2>¿Dónde pongo la próxima plata?</h2><p class="note">Cargá un monto en dólares (por ejemplo, cupones o un aporte). Lo reparte entre las categorías con faltante y, dentro de cada una, entre las (hasta 3) posiciones más lejos de su objetivo, sin pasar el tope de compra y solo con tesis verde o sin tesis. Es una propuesta: no registra nada.</p>
      <div class="row noprint"><input class="in n" id="ppM" placeholder="US$" style="width:120px" value="${vin(VAR_PP || null)}"><button class="btn primary" id="ppB">Calcular</button></div><div id="ppR"></div></section>`;
    html += `<section class="card"><h3>Excepciones</h3>${G.excepciones.length ? `<div class="scroll"><table class="t"><thead><tr><th>Límite</th><th class="l">Activo</th><th class="l">Justificación</th><th class="l">Plan</th><th>Revisar</th><th class="l">Estado</th><th></th></tr></thead><tbody>${G.excepciones.map(x => `<tr><td class="txt">${esc(x.limite)}</td><td class="txt">${esc(x.key || "")}</td><td class="txt">${esc(x.justificacion)}</td><td class="txt">${esc(x.plan)}</td><td>${dmy(x.revisar)}</td><td class="txt">${x.cerrada ? "Cerrada" : "Abierta"}</td><td class="noprint"><button class="btn sm" data-xc="${x.id}">${x.cerrada ? "Reabrir" : "Cerrar"}</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Sin excepciones registradas.</p>'}
      <details class="box noprint"><summary>Registrar una excepción</summary><div class="form" style="margin-top:10px">
        <label class="f">Límite excedido<input class="in" id="xL" list="xLl" placeholder="ej. Posición GGAL"><datalist id="xLl">${A.reglas.filter(r => !r.ok).map(r => `<option value="${esc(r.grupo === "Posición" ? "Posición " + r.key : r.nombre)}">`).join("")}</datalist></label>
        <label class="f">Activo (si corresponde)<input class="in" id="xK" placeholder="ej. GGAL"></label>
        <label class="f">Revisar el<input class="in" type="date" id="xR" value="${addD(hoy(), 90)}"></label>
        <label class="f">Plan<select class="in" id="xP"><option>Mantener</option><option>Reducir de a poco</option><option>Vender</option></select></label>
        <label class="f full">Justificación<input class="in" id="xJ"></label>
        <div class="full"><button class="btn primary" id="xG">Registrar excepción</button></div></div></details></section>`;
    const conCats = G.cumplimiento.some(x => x.cats);
    html += `<section class="card"><h3>Evolución del cumplimiento</h3>${G.cumplimiento.length ? `<div class="scroll"><table class="t"><thead><tr><th>Fecha</th><th>Reglas cumplidas</th><th>Exceso en posiciones</th>${conCats ? CLASES.map(([k]) => `<th>${k === "rv" ? "RV" : k === "rf" ? "RF" : "Liquidez"}</th>`).join("") + GRUPOS.map(([g]) => `<th>${g === "OTRAS" ? "Otras" : esc(g)} <span class="muted">(RV)</span></th>`).join("") : ""}<th class="l">Nota</th></tr></thead><tbody>${G.cumplimiento.slice().reverse().map(x => `<tr><td>${dmy(x.fecha)}</td><td>${pc(x.reglas, 0)}</td><td>${pc(x.exceso, 2)}</td>${conCats ? CLASES.map(([k]) => `<td>${x.clases && ok(x.clases[k]) ? pct(x.clases[k], 1) : "—"}</td>`).join("") + GRUPOS.map(([g]) => `<td>${x.cats && ok(x.cats[g]) ? pct(x.cats[g], 1) : "—"}</td>`).join("") : ""}<td class="txt">${esc(x.nota || "")}</td></tr>`).join("")}</tbody></table></div>` : '<p class="muted">Se guarda una foto cada vez que marcás hecho el control mensual (o con el botón de arriba).</p>'}
      <p class="note">Desde la v1.1 cada foto guarda también el peso de cada clase y de cada categoría, para ver la evolución hacia los objetivos. Las fotos anteriores midieron las posiciones sobre el total.</p></section>`;
    $("main").innerHTML = html;
    on("#tblPos tr.clic", "click", e => { location.hash = "#ficha/" + encodeURIComponent(e.currentTarget.dataset.k); });
    const calcPP = () => {
      const m = num($("ppM").value); VAR_PP = m;
      if (!(m > 0)) { $("ppR").innerHTML = '<p class="muted">Cargá un monto mayor a cero.</p>'; return; }
      const r = proximaPlata(m);
      $("ppR").innerHTML = r.res.length ? `<div class="scroll"><table class="t"><thead><tr><th>Activo</th><th class="l">Categoría</th><th>Monto</th><th>% RV hoy</th><th>% RV después</th><th>Objetivo</th></tr></thead><tbody>${r.res.map(x => `<tr class="clic" data-k="${esc(x.k)}"><td class="tk">${esc(x.k)}</td><td class="txt">${esc(x.cat || "")}</td><td><b>${usd(x.m)}</b></td><td>${pc(x.antes, 2)}</td><td>${pc(x.despues, 2)}</td><td>${pct(x.obj)}</td></tr>`).join("")}</tbody></table></div>${r.resto >= 1 ? `<p class="note">Quedan ${usd(r.resto)} sin destino dentro de los límites: pueden ir a liquidez o esperar una señal de ampliación.</p>` : ""}` : `<p class="muted">No hay posiciones con faltante y cupo: el monto puede ir a liquidez o esperar una señal.</p>`;
      document.querySelectorAll("#ppR tr.clic").forEach(tr => tr.addEventListener("click", () => { location.hash = "#ficha/" + encodeURIComponent(tr.dataset.k); }));
    };
    $("ppB").onclick = calcPP; $("ppM").addEventListener("keydown", e => { if (e.key === "Enter") calcPP(); });
    if (VAR_PP > 0) calcPP();
    $("aFoto").onclick = () => { fotoCumpl(hoy(), "Foto manual"); cambio(); };
    $("aX").onclick = () => { const h = hojasTodo(); xls("Asignacion", [h[0], h[6], h[8], h[9]]); };
    $("aP").onclick = () => pdf("Asignacion");
    $("xG").onclick = () => {
      const l = $("xL").value.trim(), j = $("xJ").value.trim(); if (!l || !j) { banner("Completá el límite y la justificación."); return; }
      G.excepciones.push({ id: uid(), limite: l, key: $("xK").value.trim().toUpperCase() || (l.startsWith("Posición ") ? l.slice(9).trim() : ""), justificacion: j, plan: $("xP").value, revisar: $("xR").value, alta: hoy() });
      cambio();
    };
    on("[data-xc]", "click", e => { const x = G.excepciones.find(y => y.id === e.currentTarget.dataset.xc); x.cerrada = !x.cerrada; cambio(); });
  }
  let VAR_PP = null;

  // ---- Controles
  function vControles() {
    const tar = tareas(), h0 = hoy();
    const venc = tar.filter(t => !t.hecho && t.fecha < h0), prox = tar.filter(t => !t.hecho && t.fecha >= h0 && t.fecha <= addD(h0, 30)), luego = tar.filter(t => !t.hecho && t.fecha > addD(h0, 30) && t.fecha <= addD(h0, 400)), hechas = tar.filter(t => t.hecho).sort((a, b) => b.hecho.localeCompare(a.hecho));
    const item = t => `<div class="tarea ${t.hecho ? "hecha" : t.fecha < h0 ? "venc" : ""}"><div class="fe">${dmy(t.fecha)}</div><div><span class="tag ${t.tipo === "Trimestral" ? "i" : ""}">${esc(t.tipo)}</span> ${t.idea ? `<a href="#ideas/${(G.ideas.find(i => i.id === t.idea) || {}).lista || "idea"}">${esc(t.titulo)}</a>` : t.ticker ? `<a href="#ficha/${encodeURIComponent(t.ticker)}">${esc(t.titulo)}</a>` : esc(t.titulo)}
      ${t.hecho ? `<div class="note">Hecho el ${dmy(t.hecho)}${t.nota ? " — " + esc(t.nota) : ""}</div>` : `<details><summary class="note">Qué hacer</summary><ol>${(PASOS[t.tipo] || []).map(p => `<li>${esc(p)}</li>`).join("")}</ol></details>`}</div>
      <div class="acc noprint">${t.hecho ? `<button class="btn sm" data-undo="${esc(t.id)}">Deshacer</button>` : `<div class="row"><input class="in" type="date" value="${h0}" data-fh="${esc(t.id)}" aria-label="Fecha en que lo hiciste" style="width:140px"><input class="in" placeholder="Nota" data-nh="${esc(t.id)}" style="width:140px"><button class="btn sm primary" data-hecho="${esc(t.id)}">Hecho</button></div>`}</div></div>`;
    let html = `<section class="card"><div class="row between"><h2>Controles</h2><div class="row noprint"><button class="btn" id="cX">Excel</button><button class="btn" id="cP">PDF</button></div></div>
      <p class="note">Semanal (viernes), mensual (último día hábil), trimestral por empresa (${G.params.salidas.revision_dias_post_balance} días después de cada balance) y anual (diciembre). Marcá cada uno con la fecha en que lo hiciste.</p>
      <h3>${venc.length ? `<span class="down">Vencidos (${venc.length})</span>` : "Vencidos"}</h3>${venc.length ? venc.map(item).join("") : '<p class="muted">Ninguno.</p>'}
      <h3>Próximos 30 días</h3>${prox.length ? prox.map(item).join("") : '<p class="muted">Ninguno.</p>'}
      <details class="box"><summary>Más adelante (${luego.length})</summary>${luego.map(item).join("")}</details>
      <details class="box"><summary>Hechos (${hechas.length})</summary>${hechas.map(item).join("")}</details></section>`;
    $("main").innerHTML = html;
    on("[data-hecho]", "click", e => {
      const id = e.currentTarget.dataset.hecho, f = document.querySelector(`[data-fh="${CSS.escape(id)}"]`).value || hoy(), n = document.querySelector(`[data-nh="${CSS.escape(id)}"]`).value.trim();
      G.controles[id] = Object.assign(G.controles[id] || {}, { hecho: f, nota: n });
      if (id.startsWith("men-")) fotoCumpl(f, "Control mensual");
      if (id.startsWith("exc-")) { /* la excepción sigue abierta hasta que se cierre o se cambie la fecha en Asignación */ }
      cambio();
    });
    on("[data-undo]", "click", e => { const c = G.controles[e.currentTarget.dataset.undo]; if (c) { delete c.hecho; delete c.nota; if (!c.prog) delete G.controles[e.currentTarget.dataset.undo]; } cambio(); });
    $("cX").onclick = () => xls("Controles", [hojasTodo()[7]]);
    $("cP").onclick = () => pdf("Controles");
  }

  // ---- Parámetros
  function vParams() {
    const p = G.params, liqC = CFG.activos.filter(a => a.tipo === "FCI");
    const inp = (grp, k, lab) => `<label class="f">${lab}<input class="in n" data-pg="${grp}" data-pk="${k}" value="${vin(p[grp][k])}"></label>`;
    let html = `<section class="card"><div class="row between"><h2>Parámetros del reglamento</h2><button class="btn primary" id="pG">Aplicar cambios</button></div>
      <p class="note">Según el reglamento, se cambian en la revisión anual (salvo un error evidente). Todos en %, salvo las relaciones (x) y las cantidades.</p>
      <h3>Asset allocation (reglamento v${esc(p.aa.version)})</h3>
      <div class="scroll"><table class="t"><thead><tr><th>Clase (sobre el total)</th><th>Objetivo</th><th>Mínimo</th><th>Máximo</th></tr></thead><tbody>${CLASES.map(([k, n]) => `<tr><td class="txt">${esc(n)}</td>${[0, 1, 2].map(i => `<td><input class="in n" data-cl="${k}" data-ci="${i}" value="${vin(p.aa.clases[k][i])}"></td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="scroll"><table class="t"><thead><tr><th>Categoría (sobre la renta variable)</th><th>Objetivo</th></tr></thead><tbody>${GRUPOS.map(([g, n]) => `<tr><td class="txt">${esc(n)}</td><td><input class="in n" data-co="${esc(g)}" value="${vin(p.aa.cat_obj[g])}"></td></tr>`).join("")}<tr><td class="txt"><b>Suma</b></td><td><b>${fmt(GRUPOS.reduce((s_, [g]) => s_ + (p.aa.cat_obj[g] || 0), 0), 1)}%</b></td></tr></tbody></table></div>
      <div class="form"><label class="f">Banda de cada categoría (± puntos)<input class="in n" data-aa="cat_banda" value="${vin(p.aa.cat_banda)}"></label><label class="f">Banda de cada posición (± % del objetivo)<input class="in n" data-aa="banda_rel" value="${vin(p.aa.banda_rel)}"></label><label class="f">Banda mínima de una posición (± puntos)<input class="in n" data-aa="banda_min" value="${vin(p.aa.banda_min)}"></label>
      <label class="f">Sector (% de la RV)<input class="in n" data-aa="sector_rv" value="${vin(p.aa.sector_rv)}"></label><label class="f">Tesis temática (% de la RV)<input class="in n" data-aa="temas_rv" value="${vin(p.aa.temas_rv)}"></label><label class="f">China (% de la RV)<input class="in n" data-aa="china_rv" value="${vin(p.aa.china_rv)}"></label>
      <label class="f">Soberanos (% de la renta fija)<input class="in n" data-rf="soberanos" value="${vin(p.aa.rf.soberanos)}"></label><label class="f">ON (% de la renta fija)<input class="in n" data-rf="on" value="${vin(p.aa.rf.on)}"></label><label class="f">Emisor de ON (% de la renta fija)<input class="in n" data-rf="emisor_on" value="${vin(p.aa.rf.emisor_on)}"></label>
      <label class="f">Plazo del plan de reacomodamiento<input class="in" type="date" id="pPF" value="${esc(p.aa.plan_fecha)}"></label></div>
      <p class="note">Foto de inicio del plan: ${dmy((p.aa.plan_base || {}).fecha)} (${Object.keys((p.aa.plan_base || {}).vals || {}).length} límites fuera de rango). El peso objetivo de cada posición se cambia en su ficha.</p>
      <h3>Topes por posición (% de la renta variable)</h3><div class="scroll"><table class="t"><thead><tr><th>Categoría</th><th>Tope de compra</th><th>Recorte al pasar</th><th>Carril</th></tr></thead><tbody>
      ${CATS.map(cat => `<tr><td class="txt">${cat}</td><td><input class="in n" data-tc="${cat}" data-ti="0" value="${vin((p.topes[cat] || [])[0])}"></td><td><input class="in n" data-tc="${cat}" data-ti="1" value="${vin((p.topes[cat] || [])[1])}"></td><td class="txt">${CARRIL[cat]}</td></tr>`).join("")}</tbody></table></div>
      <label class="f">Topes propios de un activo (uno por línea: TICKER compra recorte)<textarea class="in" id="pTA">${esc(Object.entries(p.topes_activo).map(([k, v]) => k + " " + vin(v[0]) + " " + vin(v[1])).join("\n"))}</textarea></label>
      <h3>Topes globales (% del total de la cartera)</h3><div class="form">${inp("globales", "energia_ar", "Energía argentina")}${inp("globales", "argentina", "Argentina total (tope)")}${inp("globales", "argentina_meta", "Argentina total (meta)")}${inp("globales", "emisor_ar", "Emisor argentino (acción + ON)")}${inp("globales", "posiciones", "Posiciones RV (cantidad)")}${inp("globales", "chica", "Aviso de posición chica (% del total)")}</div>
      <label class="f">Relación de CEDEARs por acción (una por línea: TICKER relación). Sin dato se calcula aproximada<textarea class="in" id="pRC">${esc(Object.entries(p.ratios_cedear || {}).map(([k, v]) => k + " " + vin(v)).join("\n"))}</textarea></label>
      <label class="f">Tesis temáticas (una por línea: Nombre: TICKER, TICKER)<textarea class="in" id="pTe">${esc((p.temas || []).map(t => t.nombre + ": " + t.tickers.join(", ")).join("\n"))}</textarea></label>
      <div><span class="note">FCI que cuentan como liquidez:</span><div class="row">${liqC.map(a => `<label class="note"><input type="checkbox" data-liq="${esc(a.id)}" ${(p.liquidez_ids || []).includes(a.id) ? "checked" : ""}> ${esc(a.nombre)}</label>`).join("")}</div></div>
      <h3>Umbrales de entrada</h3><div class="form">${inp("umbrales", "margen_calidad", "Margen base Calidad")}${inp("umbrales", "margen_calidad_flex", "Margen admitido con excepción")}${inp("umbrales", "flex_puntos", "Puntos de CAGR sobre la TIR para la excepción")}${inp("umbrales", "margen_oportunidad", "Margen base Oportunidad")}${inp("umbrales", "rel_base", "Relación base / pesimista (x)")}${inp("umbrales", "rel_opt", "Relación optimista / pesimista (x)")}${inp("umbrales", "un_tramo", "Relación para entrar en 1 tramo (x)")}${inp("umbrales", "tir_exigida", "TIR exigida por defecto")}</div>
      <h3>Salidas y controles</h3><div class="form">${inp("salidas", "tir_escalon1", "TIR base para 1.er escalón")}${inp("salidas", "tir_escalon2", "TIR base para 2.º escalón")}${inp("salidas", "estancamiento_trim", "Trimestres de estancamiento")}${inp("salidas", "rotacion_puntos", "Puntos de CAGR para rotar")}${inp("salidas", "balance_aviso_dias", "Avisar balance con (días)")}${inp("salidas", "revision_dias_post_balance", "Revisión trimestral, días después del balance")}</div>
    </section>`;
    $("main").innerHTML = html;
    $("pG").onclick = () => {
      document.querySelectorAll("[data-tc]").forEach(i => { const c_ = i.dataset.tc; p.topes[c_] = p.topes[c_] || [null, null]; p.topes[c_][+i.dataset.ti] = num(i.value); });
      const ta = {}; $("pTA").value.split("\n").forEach(l => { const x = l.trim().split(/\s+/); if (x.length >= 3) ta[x[0].toUpperCase()] = [num(x[1]), num(x[2])]; }); p.topes_activo = ta;
      document.querySelectorAll("[data-pg]").forEach(i => { const v = num(i.value); if (v != null) p[i.dataset.pg][i.dataset.pk] = v; });
      const rc = {}; $("pRC").value.split("\n").forEach(l => { const x = l.trim().split(/\s+/); if (x.length >= 2 && num(x[1]) > 0) rc[x[0].toUpperCase()] = num(x[1]); }); p.ratios_cedear = rc;
      p.temas = $("pTe").value.split("\n").map(l => { const [n, t] = l.split(":"); return n && t ? { nombre: n.trim(), tickers: t.split(",").map(x => x.trim().toUpperCase()).filter(Boolean) } : null; }).filter(Boolean);
      p.liquidez_ids = Array.from(document.querySelectorAll("[data-liq]")).filter(i => i.checked).map(i => i.dataset.liq);
      document.querySelectorAll("[data-cl]").forEach(i => { const v = num(i.value); if (v != null) p.aa.clases[i.dataset.cl][+i.dataset.ci] = v; });
      document.querySelectorAll("[data-co]").forEach(i => { const v = num(i.value); if (v != null) p.aa.cat_obj[i.dataset.co] = v; });
      document.querySelectorAll("[data-aa]").forEach(i => { const v = num(i.value); if (v != null) p.aa[i.dataset.aa] = v; });
      document.querySelectorAll("[data-rf]").forEach(i => { const v = num(i.value); if (v != null) p.aa.rf[i.dataset.rf] = v; });
      if ($("pPF").value) p.aa.plan_fecha = $("pPF").value;
      banner("Parámetros actualizados.", true); cambio();
    };
  }

  // ---- Ajustes
  function vAjustes() {
    const tok = ls.get(LK.gh);
    let html = `<section class="card"><h2>Ajustes de este aparato</h2>
      <h3>Clave de GitHub (guardado directo)</h3><p>${tok ? '<span class="ok">Este aparato guarda directo en GitHub.</span>' : "Este aparato todavía no tiene la clave: los cambios quedan solo acá hasta que la cargues."} La misma clave sirve para esta web y para la Cartera del Tablero.</p>
      <ol class="note"><li>Entrá a <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a> con tu cuenta.</li><li>Nombre: <b>Tablero y Gestión</b>. Vencimiento: el más largo que te ofrezca.</li><li>En <b>Repository access</b> elegí <b>Only select repositories</b> → <b>tablero-mercados</b>.</li><li>En <b>Permissions → Repository permissions</b>, <b>Contents</b>: <b>Read and write</b>. Nada más.</li><li>Tocá <b>Generate token</b>, copiá la clave y pegala acá abajo. Hacelo una vez en la notebook y otra en el celular.</li></ol>
      <div class="row"><input class="in" type="password" id="gTok" placeholder="github_pat_…" aria-label="Clave de GitHub" style="max-width:380px;width:100%" autocomplete="off"><button class="btn primary" id="gProbar">Probar y guardar</button>${tok ? '<button class="btn" id="gQuitar">Quitar</button>' : ""}</div>
      <h3>Exportar todo</h3><div class="row"><button class="btn" id="gX">Excel completo</button><button class="btn" id="gResp">Descargar respaldo (sin cifrar)</button><label class="btn">Cargar respaldo<input type="file" id="gFile" accept="application/json,.json" hidden></label></div>
      <p class="note">El respaldo sin cifrar es un archivo con todos tus datos de Gestión. Guardalo en un lugar seguro.</p>
      <h3>Contraseña</h3><p class="note">Es la misma de la Cartera. Si la cambiás en la Cartera, esta web te pide una vez la anterior y al guardar pasa sus datos a la nueva.</p>
      <div class="row"><button class="btn" id="gOlv">Olvidar la contraseña en este aparato</button></div>
      <p class="note">Datos de mercado: ${M ? "Yahoo, actualizados al " + esc(M.actualizado || "") + (M.avisos && M.avisos.length ? " · " + M.avisos.length + " avisos" : "") : "todavía no se generaron (se actualizan de lunes a viernes después del cierre)"}. Cartera: ${esc(D.actualizado || "")}.</p></section>`;
    $("main").innerHTML = html;
    $("gProbar").onclick = async () => {
      const t = $("gTok").value.trim(); if (!t) return;
      try { const r = await fetch(`https://api.github.com/repos/${REPO}`, { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json" } }); const j = await r.json(); if (!r.ok || !(j.permissions && j.permissions.push)) throw new Error(r.ok ? "la clave no tiene permiso de escritura" : (j.message || r.status)); ls.set(LK.gh, t); banner("Clave guardada en este aparato." + (dirty ? " Ahora tocá «Guardar cambios»." : ""), true); if (dirty) $("barTxt").textContent = "Hay cambios sin guardar."; render(); }
      catch (e) { banner("La clave no funcionó: " + esc(e.message)); }
    };
    if (tok) $("gQuitar").onclick = () => { ls.del(LK.gh); render(); };
    $("gX").onclick = () => xls("Gestion_completo", hojasTodo());
    $("gResp").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(G, null, 1)], { type: "application/json" })); a.download = "gestion_respaldo_" + Exportar.hoy() + ".json"; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 500); };
    $("gFile").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const g = JSON.parse(await f.text()); if (!g.params || !g.activos) throw new Error("no parece un respaldo de Gestión"); if (!confirm("Esto reemplaza todos los datos de Gestión por los del archivo. ¿Seguimos?")) return; G = normalizarG(g); cambio(); banner("Respaldo cargado. Tocá «Guardar cambios».", true); } catch (er) { banner("No se pudo cargar: " + esc(er.message)); } };
    $("gOlv").onclick = () => { if (!confirm("Se borra la contraseña recordada en este aparato (también para la Cartera). ¿Seguimos?")) return; ls.del(LK.key); ls.del(LK.salt); location.reload(); };
  }

  // ------------------------------------------------------------------ precios: fecha y botón «Actualizar precios»
  function precios() {
    const a = D.actualizado || "";
    $("precTxt").textContent = "Precios al " + dmy(a.slice(0, 10)) + " " + a.slice(11, 16);
    $("precBox").hidden = false;
    const ahora = new Date(), dow = ahora.getDay(), h = ahora.getHours();
    const horas = (ahora - new Date(a)) / 36e5;
    if (dow >= 1 && dow <= 5 && h >= 11 && h < 18 && horas > 1.5 && $("banner").hidden) banner(`Los precios son del ${dmy(a.slice(0, 10))} a las ${a.slice(11, 16)}. Tocá «Actualizar precios» para traer los de ahora.`);
    if (!precios.listo && window.ActualizarPrecios && !PRUEBA) {
      precios.listo = true;
      ActualizarPrecios.init({ boton: $("btnPrecios"), desde: "Gestión", base: BASE, actual: () => D.actualizado, aviso: banner,
        listo: async d => { D = d; try { M = (await getJ("data/gestion/mercado.json", 1)) || M; } catch (e) {} _C = null; render(); precios(); banner("Precios actualizados al " + dmy((d.actualizado || "").slice(0, 10)) + " " + (d.actualizado || "").slice(11, 16) + ".", true); } });
    }
  }

  window.__gestion = { evalCalc: x => evalCalc(x), hojas: () => hojasTodo(), get G() { return G; } };
  iniciar();
})();
