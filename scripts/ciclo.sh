#!/usr/bin/env bash
# Actualización en ciclo durante el horario de mercado.
# GitHub no garantiza los horarios programados (los "cada 30 minutos" se pierden seguido), así que
# cada ejecución se queda activa y actualiza cada 15 minutos hasta las 18:40 (hora argentina)
# o hasta casi el tope de 6 horas de GitHub. La siguiente ejecución programada continúa.
#
# Cada vuelta arranca desde lo último guardado en GitHub (main), no desde la copia con la que
# empezó la ejecución: si GitHub demoró el arranque horas, esa copia está vieja y al guardar chocaba
# con lo grabado en el medio, y la ejecución quedaba trabada sin guardar nada (pasó el 15/12/2026).
# Si al guardar choca con otra ejecución, descarta su vuelta y la rehace sobre lo más nuevo.
#
# Uso: scripts/ciclo.sh "<comando>" "<prefijo del commit>" <rutas a guardar...>
# Con UNA_VEZ=1 hace una sola vuelta (ejecuciones manuales o por cambios en archivos).
set -u
# Se ejecuta desde una copia: cada vuelta actualiza los archivos del repositorio (este incluido)
# y bash lee el programa a medida que lo ejecuta.
if [ -z "${CICLO_COPIA:-}" ]; then
  cp "$0" /tmp/ciclo.sh
  CICLO_COPIA=1 exec bash /tmp/ciclo.sh "$@"
fi
CMD="$1"; PREF="$2"; shift 2
RUTAS=("$@")
LIMITE=$(( $(date +%s) + 335 * 60 ))
TZ_AR=America/Argentina/Buenos_Aires

git config user.name "tablero-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

# Deja la copia de trabajo igual a lo último de main (descarta cualquier rebase o cambio a medio hacer).
sincronizar () {
  git rebase --abort >/dev/null 2>&1 || true
  git merge --abort >/dev/null 2>&1 || true
  for i in 1 2 3; do
    if git fetch -q --depth=1 origin main; then
      git checkout -q -B main FETCH_HEAD && git reset -q --hard FETCH_HEAD && return 0
    fi
    sleep 10
  done
  echo "::warning::No se pudo traer lo último de GitHub"
  return 1
}

# Una vuelta: busca datos sobre lo más nuevo y lo guarda. Si otra ejecución guardó en el medio, la rehace.
vuelta () {
  local intento
  for intento in 1 2 3; do
    sincronizar || true
    bash -c "$CMD" || echo "::warning::Falló una vuelta de actualización; se reintenta en la próxima"
    git add "${RUTAS[@]}"
    if git diff --cached --quiet; then
      echo "Sin cambios"
      return 0
    fi
    git commit -q -m "$PREF $(TZ=$TZ_AR date +'%d/%m %H:%M')"
    if git push -q origin HEAD:main; then
      return 0
    fi
    echo "Otra ejecución guardó en el medio: se rehace la vuelta sobre lo más nuevo (intento $intento)"
    sleep $(( 5 + RANDOM % 15 ))
  done
  echo "::warning::No se pudo guardar esta vuelta; se reintenta en la próxima"
}

while true; do
  vuelta
  if [ "${UNA_VEZ:-0}" = "1" ]; then break; fi
  HM=$(TZ=$TZ_AR date +%H%M); DOW=$(TZ=$TZ_AR date +%u)
  if [ "$DOW" -gt 5 ] || [ $((10#$HM)) -lt 930 ] || [ $((10#$HM)) -ge 1840 ]; then
    echo "Fuera del horario de mercado: termina."
    break
  fi
  if [ $(( $(date +%s) + 900 )) -gt "$LIMITE" ]; then
    echo "Cerca del tope de tiempo de GitHub: sigue la próxima ejecución programada."
    break
  fi
  sleep 900
done
