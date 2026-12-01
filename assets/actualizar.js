/* Botón «Actualizar precios» (Mercados, Cartera y Gestión).
   Escribe data/pedido.json con la clave de GitHub guardada en este aparato; eso dispara el workflow
   «Actualizar a pedido», que lanza las actualizaciones de Datos, Cartera y Gestión.
   Después revisa cada 45 segundos si llegaron precios nuevos y avisa. */
(function () {
  "use strict";
  const REPO = "cisnerosale-maker/tablero-mercados";
  const tok = () => { try { return localStorage.getItem("cartera.gh"); } catch (e) { return null; } };
  const b64 = s => { const u = new TextEncoder().encode(s); let r = ""; for (let i = 0; i < u.length; i += 0x8000) r += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(r); };

  async function pedir(desde) {
    const t = tok(); if (!t) throw new Error("falta la clave de GitHub en este aparato");
    const url = `https://api.github.com/repos/${REPO}/contents/data/pedido.json`;
    const h = { Authorization: "Bearer " + t, Accept: "application/vnd.github+json" };
    let sha;
    const g = await fetch(url + "?ref=main&t=" + Date.now(), { headers: h, cache: "no-store" });
    if (g.ok) sha = (await g.json()).sha; else if (g.status !== 404) throw new Error("GitHub " + g.status);
    const cuerpo = JSON.stringify({ _nota: "Lo escribe el botón Actualizar precios; dispara .github/workflows/pedido.yml", pedido: new Date().toISOString(), desde }, null, 1) + "\n";
    const p = await fetch(url, { method: "PUT", headers: h, body: JSON.stringify({ message: "Pedido de actualización de precios (" + desde + ")", content: b64(cuerpo), sha, branch: "main" }) });
    if (!p.ok) { let m = p.status; try { m = (await p.json()).message || m; } catch (e) {} throw new Error("GitHub: " + m); }
  }

  /* opciones: { boton, desde, base ("" o "../"), actual: () => fecha "actualizado" de los precios en pantalla,
                 aviso: (html, ok) => void, listo: () => void,
                 archivo: JSON a vigilar (por defecto data/cartera/datos.json), demora: texto de la espera, intentos: vueltas de 45 s antes de rendirse (16) } */
  function init(o) {
    const btn = o.boton; if (!btn) return;
    btn.addEventListener("click", async () => {
      if (!tok()) { o.aviso("Para actualizar los precios desde acá hace falta la clave de GitHub en este aparato (la misma de «Guardar cambios»).", false); return; }
      btn.disabled = true; const txt = btn.textContent; btn.textContent = "Pidiendo…";
      const antes = o.actual();
      try { await pedir(o.desde); }
      catch (e) { o.aviso("No se pudo pedir la actualización: " + e.message, false); btn.disabled = false; btn.textContent = txt; return; }
      btn.textContent = "Actualizando…";
      o.aviso("Pedido enviado. GitHub está actualizando los precios: en " + (o.demora || "3 a 5 minutos") + " la página se refresca sola (podés seguir usándola).", true);
      let n = 0;
      const t = setInterval(async () => {
        n++;
        try {
          const r = await fetch(o.base + (o.archivo || "data/cartera/datos.json") + "?t=" + Date.now(), { cache: "no-store" });
          const d = await r.json();
          if (d.actualizado && d.actualizado !== antes) { clearInterval(t); btn.disabled = false; btn.textContent = txt; o.listo(d); return; }
        } catch (e) { /* se reintenta */ }
        if (n >= (o.intentos || 16)) { clearInterval(t); btn.disabled = false; btn.textContent = txt; o.aviso("Los precios nuevos todavía no llegaron. GitHub a veces demora: recargá la página en unos minutos.", false); }
      }, 45000);
    });
  }
  window.ActualizarPrecios = { init };
})();
