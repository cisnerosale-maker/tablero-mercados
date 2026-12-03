# Tablero de Mercados · Estudio Cisneros

Web propia con dólar, riesgo país, tasas, bolsas, metales, energía y granos.
Se actualiza sola cada 30 minutos en horario de mercado, gratis, sin depender de ninguna computadora.

**Dirección:** https://cisnerosale-maker.github.io/tablero-mercados/

## Cómo funciona

- **GitHub** guarda los archivos y, cada 30 minutos, corre un programa (`scripts/update_data.py`) que busca los datos y los guarda en `data/data.json`.
- **GitHub Pages** publica `index.html` como página web.
- La página lee ese archivo. Los dólares (oficial, MEP, CCL y mayorista) además se refrescan en vivo cada 5 minutos desde el navegador, con el mercado abierto.
- Cada tarjeta tiene un enlace **"Ver fuente"** a la página de donde sale el dato.

## Horarios

| Momento | Qué se muestra |
|---|---|
| Antes de las 10:30 (dólares) o de las 11:00 (riesgo país y Merval) | Cierre del día hábil anterior, con su variación real |
| Durante la rueda | Valor del día, marcado **"en vivo"** (dólares) o **"en curso"** (riesgo país y Merval) |
| Después de las 17:30 | Cierre del día |
| Fines de semana y feriados | Último cierre |

Las actualizaciones automáticas corren cada 30 minutos de lunes a viernes, de 10 a 18:30, y una vez por día los fines de semana. GitHub a veces las demora 20 o 30 minutos en horas de mucho uso.

## Archivos

| Archivo | Para qué sirve | ¿Se edita? |
|---|---|---|
| `index.html` | La página que se ve | Sí, para cambiar diseño, textos o qué tarjetas aparecen |
| `scripts/update_data.py` | El programa que busca los datos | Sí, para agregar o cambiar fuentes |
| `.github/workflows/actualizar.yml` | El horario de las actualizaciones | No hace falta |
| `requirements.txt` | Programas que instala GitHub | No hace falta |
| `data/data.json` | Los datos del último corte | No: lo escribe el programa solo |
| `data/historial.json` | Historia de datos que no tienen fuente histórica (pizarra Rosario, plazo fijo, Merval, riesgo país del día) | No: lo escribe el programa solo |
| `data/manual.json` | Valores de carga manual (hoy sin uso) | Solo si se vuelven a mostrar esas tarjetas |

**Importante:** `update_data.py` va siempre dentro de la carpeta `scripts`. Para subirlo, entrar primero a esa carpeta y recién ahí usar *Add file → Upload files*.

## Fuentes

| Dato | Fuente | Frecuencia |
|---|---|---|
| Dólar oficial, MEP, CCL y mayorista | dolarapi.com (en vivo) y argentinadatos.com (historia) | 5 minutos en la página |
| Brecha CCL / oficial | Cálculo propio | Con los dólares |
| Real brasileño | Banco Central de Brasil (dólar PTAX) | Diaria |
| Peso chileno | Banco Central de Chile (dólar observado, vía mindicador.cl) | Diaria |
| Euro | Banco Central Europeo (tipo de referencia, vía frankfurter) | Diaria |
| Real, peso chileno y euro en pesos | Cálculo propio con el dólar mayorista | Diaria |
| Riesgo país Argentina | Rava Bursátil (dato del día) y argentinadatos.com (historia) | 30 minutos |
| Plazo fijo BNA 30 días | argentinadatos.com (BCRA) | 30 minutos |
| Inflación mensual | argentinadatos.com (INDEC) | Mensual |
| Merval | Rava Bursátil (MSCI Merval) | 30 minutos |
| Merval en dólares | Cálculo propio: Merval / CCL | 30 minutos |
| S&P 500, Nasdaq, Dow Jones, Ibovespa, VIX, índice dólar, bono EE.UU. 10 años | Yahoo Finance | 30 minutos (demora ~15 min) |
| Chile | Yahoo Finance: índice IPSA si está disponible; si no, el ETF ECH en dólares | 30 minutos |
| Cobre, oro, plata, Brent, WTI | Yahoo Finance (futuros) | 30 minutos |
| Soja, maíz, trigo en Chicago | Yahoo Finance (futuros CBOT), convertidos a US$ por tonelada | 30 minutos |
| Pizarra Rosario | Cámara Arbitral de Cereales (Bolsa de Comercio de Rosario) | Diaria |

## Para tener en cuenta

- **Merval:** desde el 19/10/2026 lo calcula MSCI con una base nueva de 100.000 puntos. El viejo S&P Merval cerró en 2.848.945 puntos el 16/10 y se dejó de calcular; algunas plataformas (TradingView, Investing) todavía muestran ese valor congelado. La historia anterior al cambio se muestra reescalada a la base nueva, para que el gráfico y los promedios sean comparables.
- **IPSA:** también pasó a MSCI en octubre de 2026. Mientras Yahoo no publique el índice nuevo, se muestra el ETF de Chile (ECH) en dólares.
- **Petróleo:** cuando Yahoo cambia de contrato de futuros, la variación del día no se muestra porque compara dos contratos distintos. La tarjeta lo aclara.
- **Datos viejos:** si un dato tiene más de 5 días (45 en el caso de la inflación), la tarjeta se marca como **"dato viejo"** con borde punteado.
- **MM50 y MM200:** promedio de las últimas 50 y 200 ruedas. **Prom. año:** promedio desde el 1 de enero.

## Si algo deja de funcionar

- **Un dato muestra "dato viejo":** esa fuente no respondió. Al pie de la página, en *Avisos de la última actualización*, figura el motivo.
- **No se actualiza nada:** en *Actions*, fijarse si la última corrida tiene una cruz roja y abrirla para ver el error.
- **Forzar una actualización:** *Actions → Actualizar datos → Run workflow*.
- **Ver la página nueva después de un cambio:** esperar uno o dos minutos y recargar con Ctrl + F5.
- **GitHub pausa las tareas programadas** de repositorios sin actividad durante 60 días. Como el tablero guarda datos todos los días, no debería pasar; si pasa, en *Actions* aparece un botón para reactivarlas.
- **Rava o la Bolsa de Comercio de Rosario cambian el diseño de su página:** el dato puede dejar de leerse hasta ajustar el programa.

## Sección Precio vs EPS (`eps.html`)

Relación entre la cotización y el EPS diluido de cada acción: P/E histórico (mediana, mínimo, máximo, percentil de hoy), precio y EPS en base 100, bandas de P/E, cuánto de la suba vino por ganancias y cuánto por múltiplo, y correlación entre las variaciones de EPS y de precio. Vista anual (ejercicios fiscales + hoy) y trimestral (EPS de los últimos 12 meses al cierre de cada trimestre).

| Archivo | Para qué sirve | ¿Se edita? |
|---|---|---|
| `eps.html` | La página | Solo para cambiar diseño |
| `data/eps/acciones.json` | Lista de acciones | Sí, para sumar una acción |
| `data/eps/historia.json` | EPS anuales y trimestrales y precios de cierre. **Acumulativo: nunca se borra ni se pisa nada** | No a mano |
| `data/eps/actual.json` | Precio de hoy y avisos | No: lo escribe el programa |
| `data/eps/carga.xlsx` | Planilla opcional para cargar historia (columnas: Ticker, Nombre, Tipo, Fecha de cierre, EPS diluido, EPS LTM) | Opcional |
| `scripts/update_eps.py` | Busca precios y EPS nuevos | No hace falta |
| `.github/workflows/eps.yml` | Horario: 4 veces por día hábil y una después del cierre de EE.UU. | No hace falta |

- **Carga inicial (19/11/2026):** 62 empresas. META, MSFT, NVDA, ADBE y SFM con EPS de TIKR; el resto, y todos los precios de cierre, desde la planilla de stockmcp.net (`Panel_Largo`). Los ejercicios y trimestres siguientes se suman solos desde Yahoo Finance; si Yahoo mide el EPS en otra base (moneda, ratio de ADR, clase de acción), no se usa y aparece un aviso.
- **Empresas marcadas con ⚠:** tienen datos a revisar (pesos reexpresados, ratio de ADR, dividendos en acciones); la página muestra el motivo.
- **Si Yahoo trae otro valor** para un período ya cargado, se deja el cargado y aparece un aviso.
- **Splits:** se registran y la página ajusta en pantalla los datos anteriores; el archivo no se modifica.
- **Sumar una acción:** agregarla en `acciones.json` (arranca con unos 4 años de Yahoo) o cargar su historia con `carga.xlsx`.
- **Forzar una actualización:** *Actions → Actualizar EPS → Run workflow*.

## Sección Riesgo de mercado (`riesgo.html`)

Monitor general del mercado con **dos puntajes de 0 a 100**, para EE.UU. (S&P 500) y para Argentina:

- **Valuación** (¿qué tan caro?): 100 = muy caro.
- **Señales** (¿se está rompiendo?): 100 = deterioro fuerte.

Los dos se cruzan en una **matriz de 3 × 3** que sugiere una postura (y, en EE.UU., un rango de liquidez). Estar caro no alcanza para vender: hace falta que además aparezca deterioro.

| Puntaje | Indicadores (peso) |
|---|---|
| EE.UU. · Valuación | P/E forward (30), prima de riesgo (30), CAPE (20), concentración SPY vs RSP (20) |
| EE.UU. · Señales | Amplitud: % de acciones sobre su media de 200 días (25), tendencia del S&P 500 (20), spread High Yield (20), VIX (15), revisiones del EPS forward (20) |
| Argentina · Valuación | Merval en dólares, percentil desde 2014 (65), riesgo país (35) |
| Argentina · Señales | Riesgo país, cambio en 3 meses (25), tendencia del Merval en US$ (25), reservas del BCRA (20), tipo de cambio real (15), brecha (15) |

La página muestra además: evolución semanal de los puntajes, qué marcaba cada indicador en fechas clave (18/09/2026, máximo, mínimo y hoy), el plan de reingreso por caída desde máximos, el **backtesting desde 1991** y el **informe semanal** de los viernes.

| Archivo | Para qué sirve | ¿Se edita? |
|---|---|---|
| `riesgo.html` | La página | Solo para cambiar diseño |
| `scripts/update_riesgo.py` | Busca los datos y calcula indicadores y puntajes. Arriba están los **pesos** (`PESOS`) | Sí, para cambiar pesos |
| `scripts/riesgo_comun.py` | Fuentes, zonas y la **matriz** con los rangos de liquidez | Sí, para cambiar la matriz |
| `scripts/backtest_riesgo.py` | Backtesting con el modelo reducido | No hace falta |
| `data/riesgo/factset.json` | P/E forward semanal de FactSet. **Acumulativo: no borrar filas** | Lo carga la tarea programada de los viernes |
| `data/riesgo/actual.json` | Lo que lee la página | No: lo escribe el programa |
| `data/riesgo/historial.json` | Un registro por día con puntajes y valores. **Acumulativo: nunca se borra** | No |
| `data/riesgo/backtest.json` | Resultados del backtesting | No |
| `data/riesgo/informe.json` | Informe semanal | Lo escribe la tarea programada de los viernes |
| `data/riesgo/sp500.json` | Lista de empresas del S&P 500 (respaldo) | No |
| `.github/workflows/riesgo.yml` | Horario: días hábiles 19:45; sábados 9:00 (con backtesting); y cada vez que cambia `factset.json` | No hace falta |

- **Umbrales:** cada tarjeta muestra los suyos. Están en la lista `A` de `update_riesgo.py` como pares (valor, puntaje).
- **Fuentes:** Yahoo Finance, FRED (tasa real, High Yield, curva), multpl.com (CAPE), FactSet (P/E forward), argentinadatos.com, Rava, BCRA (reservas e ITCRM) y Wikipedia (lista del S&P 500).
- **Amplitud:** se calcula con las empresas que hoy forman el índice (sesgo de supervivencia en la historia).
- **Forzar una actualización:** *Actions → Riesgo de mercado → Run workflow*.

## Sección Sectores (`sectores.html`)

Valuación de los 11 sectores GICS del S&P 500 (Communication Services, Consumer Discretionary, Consumer Staples, Energy, Financials, Health Care, Industrials, Information Technology, Materials, Real Estate, Utilities) contra sus promedios de 3, 5 y 10 años, con la diferencia de cada ratio dentro de cada sector.

| Ratio | Valor actual | Promedios |
|---|---|---|
| P/E | worldperatio.com (ETF del sector, diario) | worldperatio (3, 5 y 10 años) |
| P/E forward | Siblis Research (mensual) | Sin promedio comparable |
| P/Valor libros, EV/EBITDA | Siblis Research (mensual) | Damodaran (3, 5 y 10 eneros) |
| P/Ventas | Yahoo Finance (ETF del sector, diario) | Damodaran (3, 5 y 10 eneros) |

- **Diferencia:** se calcula contra la misma fuente del promedio. Para Damodaran, su último enero llevado a hoy por la variación del ETF.
- **Ratio principal:** P/E (tecnología, comunicación, consumo, salud), EV/EBITDA (energía, materiales, industriales, servicios públicos, bienes raíces), P/Valor libros (financieras).
- **Damodaran:** `scripts/build_damodaran.py` arma `data/sectores/damodaran.json` una vez por año (febrero). Industrias agrupadas en sectores con las reglas `SECTOR_REGLAS`.
- **Respaldo:** si worldperatio o Siblis no responden desde GitHub, se usa `data/sectores/manual.json`, que completa la tarea programada de los viernes.
- `data/sectores/historial.json` guarda un registro por día (acumulativo).

## Agregar o quitar indicadores

- **Quitar una tarjeta o cambiar el orden:** en `index.html`, lista `SECCIONES`.
- **Agregar algo que cotiza en Yahoo Finance:** una línea en la lista `YAHOO` de `scripts/update_data.py` y el código en `SECCIONES` de `index.html`.
- **Agregar un dato de otra fuente:** hace falta código nuevo en `scripts/update_data.py`.

---
Estudio Cisneros · Marcos Juárez · alejandro.estcisneros@gmail.com · +54 3472 589009

Datos de fuentes públicas con hasta 30 minutos de demora. No constituye asesoramiento financiero.

## Sección Países (`paises.html`)

Confianza de 13 países (Argentina, Brasil, Chile, Uruguay, Colombia, España, Italia, Tailandia y Japón, más EE.UU., Alemania, México y Perú de referencia): reservas, deuda, resultado fiscal, cuenta corriente, inflación, tasas, desempleo, riesgo país, bono a 10 años, moneda e índice bursátil en dólares, con semáforo por indicador, medianas por grupo, ranking general y una ficha por país (`paises.html#AR`, `#BR`…).

| Archivo | Para qué sirve | ¿Se edita? |
|---|---|---|
| `scripts/update_paises.py` | Junta los datos y calcula semáforos, puntajes y ranking | Sí, para cambiar fuentes, umbrales o pesos |
| `data/paises/actual.json` | Lo que lee la página | No: lo escribe el programa |
| `data/paises/macro.json` | Datos macro (FMI, OIT, Banco Mundial, BIS, BCRA): se renuevan una vez por día | No |
| `data/paises/historial.json` | Historia propia de los bonos a 10 años | No |
| `data/paises/series.json` | Historia de hasta 10 años para los gráficos (diaria 200 días, semanal hasta 5 años, mensual después): se rearma una vez por día | No |
| `data/paises/merval_sp.json` | Cierres del S&P Merval desde 2016 hasta el 16/10/2026 (base del empalme con el MSCI Merval) | No |
| `data/paises/manual.json` | Calificaciones (S&P, Moody's, Fitch) y riesgo país de Uruguay | Sí, cuando cambia una calificación |

Corre dentro de **Actualizar datos** (cada 15 minutos en horario de mercado, después de `update_data.py`) y con el botón **Actualizar mercados** de la página. Si una fuente falla, se conserva el último dato bueno y queda el aviso al pie de la página.
