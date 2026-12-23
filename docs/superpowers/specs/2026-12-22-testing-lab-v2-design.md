# Testing Lab v2: logs seleccionados de Live, hipótesis y evidencia

Estado: **aprobado con correcciones** (Mario, 2026-12-22) · Revisión 2 del diseño
Fuentes: `LGS_Testing_Lab_v2.md` (requisitos, revisión 3) y `LGS_Revision_Diseno_TL2.md` (respuesta de Mario al primer borrador: cuatro correcciones, decisiones D1 a D12 y siete pruebas adicionales). Esta revisión incorpora todo ello; la sección 12 dice qué cambió respecto al borrador.

Idioma: este documento va en español porque lo aprueba Mario. Código, identificadores y textos de la interfaz siguen en inglés. `PLAN.md` y `DATA_MODEL.md` se actualizan en inglés.

---

## 1. Intención

En Pokémon TCG Live los rivales no representan el meta de un Regional. Mario pega las partidas que él elige; LGS extrae del log lo que tiene valor competitivo y decide, con reglas fijadas de antemano, si cada partida cuenta para la hipótesis en curso. El resultado buscado es separar "voy 40–60" de "voy 32–15 contra lo que me importa".

Prioridades, en este orden: integridad estadística, trazabilidad de los datos, facilidad de registro desde el móvil.

Testing Lab pasa a ser el centro de la aplicación. AI Review (M6) y M7 quedan en pausa.

### Objetivos
- Pegar, revisar un resumen y guardar, sin campos obligatorios en el caso claro. Meta: menos de 10 segundos de interacción.
- Extracción determinista del log: sin modelo, sin red, sin clave, sin archivo de cartas.
- Clasificación automática contra los objetivos del plan, ciega al resultado.
- Cada cifra declara denominador, elegibilidad y exclusiones, y abre exactamente las partidas que la componen.

### No objetivos
- Registrar todas las partidas de Live, estimar las omitidas, o filtrar por "partida avanzada".
- Predecir un Regional, medir la frecuencia real de bricks o atribuir causalidad a una carta.
- Sistema multiusuario. Experimentos A/B. Motor de reglas genérico para hipótesis.
- Extraer reglas de la hipótesis escrita en lenguaje libre.
- Firmas de arquetipo desde decklists descargadas.
- Cambios en el parser v2, la anonimización o el servicio de AI Review.
- Reanalizar importaciones antiguas (D2: cualquier reanálisis será explícito y con vista previa, más adelante).

### Anti-objetivos (fracaso aunque "funcione")
- Que el alcance de una partida dependa de haber ganado o perdido, o que los objetivos sirvan para desempatar un arquetipo.
- Un dato ausente contado como derrota, empate o cero.
- Una concesión 0–0 sumando en cualquier total, racha, progreso o denominador.
- Un mismo juego alimentando dos planes, o contado dos veces tras sincronizar.
- Partidas de otra persona en mis números, o heredando mi identidad, mi versión o mi plan.
- Dos copias del texto de un log.
- Que una mejora del parser, del meta o de los alias cambie en silencio la muestra pasada.
- Declarar validado con fixtures sintéticos lo que solo se comprueba con Live real, con sync real o en un móvil real.

---

## 2. Restricciones

| Área | Restricción |
|---|---|
| Stack | React 19, TypeScript, Vite 8, Dexie, Zod 4. Yarn 1. Sin dependencias nuevas |
| Lógica | Funciones puras y deterministas, comprobables fuera de React. Una sola implementación de cada métrica, en `src/stats/` |
| Persistencia | Sin `upgrade()` que transforme datos. Los hechos de un juego no se recalculan desde el texto en segundo plano. Las decisiones (estado, alcance) se derivan de los hechos guardados en cada lectura |
| Sync y backup | Misma política que el resto de datos personales. Nada a consola ni analítica |
| Móvil | Primero 390 px, 100% de la funcionalidad |
| Compatibilidad | QuickLog, entrada manual, BO3 manual, importaciones anteriores y backups v1 a v6 siguen funcionando |
| Entrega | Datos aislados. Sin despliegues, sin acceso a la base de producción, sin publicar logs |
| Idioma de la interfaz | Inglés |

---

## 3. Punto de partida (auditoría)

Comprobado el 2026-12-22 en `feature/m3-meta-intelligence` (M1 a M6; `main` en v1.4.0): v1.10.0, Dexie v8, backup v6. `yarn test` 2604/2604, `yarn build` correcto, `yarn lint` con 18 errores y 1 warning previos.

**Los dos logs reales contra los parsers de hoy:**

| | Parser v1 (Import) | Parser v2 (AI Review) |
|---|---|---|
| Log A (Markdown, entidades HTML) | No encuentra jugadores | No encuentra jugadores |
| Log B, resultado | `null`: la última línea no lleva punto | Desconocido; marca el log como truncado |
| Log B, mano inicial | Incorrecta | Desconocida |
| Log B, premios | 5 y 4 | 5 y 4, degradados a "inferido" |
| Log B, sublíneas `•⁠` | Contaminan las cartas vistas | Tratadas como listas: se pierden robos y Pokémon del rival |
| Arquetipo sugerido | Ninguno | n/d |

Los logs reales terminan con `Opponent conceded. <nombre> wins.` ("Opponent" literal). Los fixtures de `evals/` usan otra redacción.

**Qué se reutiliza:**

| Pieza | Decisión |
|---|---|
| Parser v1 (`src/utils/ptcgLiveLog.ts`) | Sale del flujo de importación. Inventaba datos: premios desconocidos = 0, "first" por defecto, rival siempre `certain` |
| Parser v2 | **No se toca.** Su tabla `LINE_PATTERNS` es el punto de partida de la gramática nueva y su modelo `observed / inferred / unknown` se mantiene |
| `groupIntoSeries` (`src/utils/series.ts:149`) | Compuerta de casi todas las estadísticas. Aquí entra toda exclusión nueva |
| `seriesRepo` | Transaccional, listas blancas, Undo exacto por instantánea |
| `planStats`, `matchStats`, Wilson | Se amplían. `targetWinRate` existe y ninguna estadística lo lee |
| Snapshots (M4) | Inmutables; de ellos solo se necesitan `archetypes[].entries` y `coverage.classifiedEntries` |
| Catálogo de arquetipos | `id, name, icons (1 o 2), source`. Semilla de agosto de 2026 sin Alakazam ni Mega Scrafty ex |
| `src/ai/reviews/hash.ts` | sha256 reutilizable para la huella |

---

## 4. Brechas

| # | Requisito | Hoy |
|---|---|---|
| G1 | Leer Markdown, entidades, NBSP, U+2060, viñetas, CRLF, apóstrofos, punto final opcional | Ningún parser lee el log A; ambos fallan el final del B |
| G2 | Dueño del log frente a perfil activo | "No encontrado" es un aviso |
| G3 | Cronología con turno global, turno propio, fase y líneas fuente | No existe |
| G4 | Primer ataque verificable, primer KO, primer premio por lado, ritmo | No existe |
| G5 | Dos registros de premios con procedencia | Un contador y una lista de nombres |
| G6 | Regla 0–0 con "desconocido ≠ cero", decidida antes de cualquier pregunta | La concesión no se guarda; desconocido = 0 |
| G7 | Arquetipo con ID, candidatos, evidencia y confianza | Mejor coincidencia de iconos; empates por orden del catálogo |
| G8 | Origen de captura con una sola autoridad | Solo `series.testingPlanId` |
| G9 | Archivar ignoradas y ajenas sin sesión, versión ni resultado | Toda serie exige sesión, deck, versión y resultado |
| G10 | Criterios congelados con evidencia explícita | Objetivos editables siempre |
| G11 | Métrica principal estructurada | Solo texto libre |
| G12 | Top N por presencia con pesos conservados | Pesos no guardados |
| G13 | Partición total / objetivos / fuera / por confirmar | "Overall" y "Off-plan" |
| G14 | Objetivo de WR frente a observado | `targetWinRate` sin uso |
| G15 | WR ponderado por meta con cobertura | No existe |
| G16 | Tasa de ritmo con cuatro categorías | No existe |
| G17 | Cada cifra abre sus partidas; los filtros reproducen el cálculo | History no filtra por URL |
| G18 | Correcciones auditadas | Resultado y rival editables sin rastro |
| G19 | Duplicados por contenido, identidad estable | Nada |
| G20 | Cero campos obligatorios | Setup, brick, rival y causa son obligatorios |
| G21 | Importar desde el plan y desde History | `/import-log` solo desde menús |
| G22 | Pausar AI Review | Botón visible |

---

## 5. Enfoques considerados

### 5.1 Motor de lectura

| Opción | Descripción | Decisión |
|---|---|---|
| A | Ampliar el parser v2 | Descartada: v2 existe para anonimizar (borra líneas y cartas, corta eventos, sin líneas fuente); tocarlo arriesga la anonimización y cambia el hash de las revisiones guardadas |
| **B** | **Motor local nuevo en `src/live/`** que parte de la gramática de v2 | **Elegida y aprobada** |
| C | Capa sobre la salida de v2 | Descartada: hereda las pérdidas de v2 |

### 5.2 Dónde vive una captura

El borrador guardaba los hechos en la fila del juego (`matchLogs`). Las correcciones 1 y 3 y la decisión D3 lo hacen inviable: una ignorada o un log ajeno no pueden exigir sesión, versión, rival ni resultado, y una partida necesita una identidad estable distinta de la huella de su texto.

| Opción | Descripción | Decisión |
|---|---|---|
| 1 | Hechos en la fila del juego | Descartada: obliga a inventar sesión, deck y resultado para archivar |
| **2** | **Tabla propia `liveCaptures`: una fila por log pegado**, con identidad estable, huella, texto, hechos y auditoría. Solo las capturas mías y computables generan además una serie y un juego | **Elegida** |
| 3 | Derivar todo del texto en cada lectura | Descartada: un backup sin logs perdería el estado, y una mejora del parser cambiaría la muestra pasada |

Consecuencias de la opción 2:
- El texto del log vive **solo** en la captura. El juego creado a partir de una captura no escribe `gameLog`.
- `MatchLog` no cambia de forma: `result` sigue siendo obligatorio, porque una captura sin resultado no genera juego hasta resolverse.
- History muestra dos cosas: las series de siempre y las capturas archivadas.

---

## 6. Diseño

### 6.1 Tubería de lectura (`src/live/`, funciones puras)

El orden es parte del contrato: **la elegibilidad se decide antes de cualquier pregunta** y antes de saber de quién es el log.

```
texto pegado
  1. normalize()          copia limpia + mapa a líneas originales
  2. splitGames()         una entrada por partida, sin fusionar
  3. buildTimeline()      eventos por nombre de jugador, sin perspectiva
  4. gameCondition()      integridad, final, tomas acumuladas de AMBOS
  5. disposition()        ¿concesión 0–0?  → archivar y terminar, sin preguntas
  6. resolveOwner()       ¿de quién es?    → si es ajeno, archivar y terminar
  7. deriveFacts()        mi perspectiva: orden, resultado, ritmo, premios
  8. identifyOpponent()   ID o candidatos, evidencia, confianza
  9. classifyScope()      solo aquí interviene el plan
```

Los pasos 1 a 8 no conocen el plan ni sus objetivos.

**Normalización.** Sobre una copia: quita `**` y `\` de Markdown, decodifica entidades HTML a texto plano (nunca se renderiza HTML), convierte NBSP y caracteres de formato (U+2060 incluido) en espacios, unifica CRLF y apóstrofos, acepta punto final ausente. Distingue dos niveles de sublínea (`- ` o `•⁠ ` para efectos; `• ` con sangría para listas de cartas). Cada línea limpia recuerda su número de línea original.

**Varias partidas pegadas.** Se separan por cabeceras `Log N` y por una segunda sección `Setup`. Cada una es un registro independiente. Nunca se infiere un BO3 por haberse pegado juntas.

**Cronología.** Cada evento: jugador (por nombre), `globalTurn`, `ownTurn`, `phase` (`setup | turn | checkup`), `type`, `cards`, `count`, `lines`, `certainty`. Reglas:
- Pokémon Checkup no abre turno y es un evento **entre turnos**: no pertenece al turno que lo precede (D7).
- Un turno propio se cierra con su última acción antes del Checkup o de la siguiente cabecera.
- **Ataque verificado** es únicamente una línea con evidencia explícita: `used X on <objetivo> for N damage`. Una línea `used X` sin esa forma es una acción **ambigua**, aunque sea la última del turno o preceda a una concesión; no entra en ninguna cifra de ataques verificados. No hay mapeo de acciones en esta versión.
- El daño sale de la línea del ataque; el desglose se adjunta y no se suma otra vez.
- KO y premios son hechos propios, atribuidos por lo que dice su línea, nunca al dueño del turno ni a la presencia de un ataque.
- Las líneas de contadores de daño traen a veces el dueño equivocado (ocurre en los dos logs del anexo). El evento se guarda con el dueño marcado dudoso y no sirve para atribuir cartas.
- Con el inicio cortado no se numera T1.
- Una línea no reconocida se conserva como evento sin clasificar.

**Condición del juego** (paso 4), hechos independientes entre sí:

| Hecho | Valores |
|---|---|
| `integrity` | inicio íntegro o cortado; final íntegro o cortado; líneas sin leer |
| `end` | `concession` · `prizes` · `other_confirmed` · `unknown`, con certeza |
| `takes` por jugador | total acumulado y si el recuento es **confirmado** o **incierto** |
| `result` | ganador conocido o **ausente** |
| `owner` | se resuelve en el paso 6: `mine` · `other` · `unresolved` |

Un premio tomado de identidad oculta cuenta como toma. Reponer la zona de premios después de tomar no devuelve el recuento a cero. Un recuento solo es "confirmado en cero" con el log íntegro de Setup a final y sin líneas ilegibles en medio.

**Disposición** (paso 5): función pura sobre los hechos guardados. Se recalcula tras cualquier corrección **a partir de los hechos**, sin volver a interpretar el texto con otro parser.

| Hechos | Disposición | Qué pasa |
|---|---|---|
| Concesión confirmada y cero tomas confirmadas para ambos | `ignored_zero_prize_concession` | Se archiva en History. No se pregunta dueño, versión, rival ni resultado. No se asocia a ningún plan |
| Concesión, recuento incierto y ninguna toma visible | `pending_verification` | Archivada, fuera de todo cómputo, hasta confirmar o pegar el log completo |
| Concesión y al menos una toma de cualquiera | sigue | |
| Otro final confirmado, con o sin premios | sigue | |
| Dueño distinto del perfil (paso 6) | `other_owner` | Se archiva. Sin sesión, sin versión, sin plan |
| Mío, sin resultado | `pending_result` | Archivada hasta completar el resultado |
| Mío, con resultado | `computable` | Genera serie y juego |

**Dueño** (paso 6). El dueño del log es el lado con información privada: mano inicial listada y robos con nombre. Si coincide con alguno de mis nombres de Live, es mío. Si no, se pregunta "Whose log is this?": "Mine" (añade el nombre a mis nombres) o "Someone else's" (se archiva). Nunca se asume que soy el ganador, quien lanzó la moneda o el primer nombre.

**Hechos desde mi perspectiva** (paso 7): orden de salida (validado contra el primer turno visible; si se contradicen queda dudoso), turnos, primer ataque verificado por lado, primer KO, primer premio por lado con turno propio y global y con su fase, quién tomó primero, premios por turno. Cada hecho lleva `{ value, source }`, con `source` en `observed | inferred | manual | unknown`.

**Premios.** Dos registros:
1. *Tomas* de ambos lados: evento `took a Prize card` / `took N Prize cards` con las líneas `X was added to <receptor>'s hand` que le siguen, del mismo receptor y hasta N. `A card was added` es identidad oculta. Robos, búsquedas, cartas devueltas, KO o `4 Prize cards: 240 damage` no son tomas.
2. *Mis seis premios iniciales*: multiconjunto de seis espacios sin posición, cada uno `observed_on_take | declared | deduced_unique | unknown`. Si algún efecto pudo cambiar la zona, las obtenidas se separan de las iniciales y se marca el supuesto. Una concesión no completa los seis. No se deduce nada restando la decklist.

### 6.2 Identificación del rival

Entrada: los Pokémon que el rival mostró **con acciones propias**.

| Señal | Peso |
|---|---|
| Evolucionó a él, o hizo con él un ataque verificado | Fuerte |
| Usó una acción suya (ambigua) o una habilidad | Media |
| Lo jugó a banca o activo | Débil |
| Solo fue su Pokémon de apertura | Muy débil |
| Mencionado como objetivo, descarte o daño | No cuenta |

Se compara contra todo el catálogo (nombre e iconos, tolerando el orden de palabras de los slugs). Devuelve candidatos, evidencia con líneas y confianza:

- **Alta:** un único mejor candidato cuyo Pokémon característico tiene señal fuerte **y** discrimina: ningún otro arquetipo del catálogo queda cubierto por las mismas señales. Una sola carta compartida o de apoyo nunca da confianza alta, aunque el catálogo devuelva un solo candidato.
- **Familia:** las señales alcanzan para la familia (por ejemplo, "Dragapult") pero no para la variante. Se preselecciona la mejor y se pide confirmar. Guardar sin confirmar deja la captura "por confirmar".
- **Baja o sin coincidencia:** se pregunta "What deck did your opponent play?" con candidatos y "I don't know". Si no hay entrada en el catálogo se propone el nombre observado sin forzar un ID. Nunca se etiqueta como rogue.

**Los objetivos del plan nunca intervienen**: ni para desempatar, ni para puntuar, ni para decidir la confianza.

### 6.3 Origen, vínculo efectivo y alcance

**Una sola autoridad para el origen.**

| Registro | Quién dice a qué campaña pertenece |
|---|---|
| Captura de Live nueva | `liveCaptures.planId`, y nada más |
| Entrada manual y registros anteriores | `series.testingPlanId`, con el contrato histórico ("registrada en el plan") |

Para una serie nacida de una captura **no** se usa "`planId` o `testingPlanId`": si discreparan, el mismo juego alimentaría dos planes. Las estadísticas de un plan leen, para Live, solo las capturas cuyo `planId` es ese plan; un `testingPlanId` obsoleto hacia otro plan en una serie de Live se ignora.

**Vínculo efectivo.** `series.testingPlanId` en una serie de Live existe solo si se cumplen las tres condiciones: la captura es **computable**, el contexto es **compatible** y el rival está **dentro de los objetivos**. Lo escribe el repositorio al guardar y al corregir. La reparación tras sync o restore aplica las mismas tres condiciones (no solo el alcance) y limpia cualquier vínculo que no las cumpla.

```ts
type Scope = 'included' | 'outside_targets' | 'opponent_pending'

function classifyScope(input: {
  contextCompatible: boolean
  opponentArchetypeId: string | null
  frozenTargetIds: ReadonlySet<string>
}): Scope | 'incompatible'
```

La firma no admite resultado, duración, turno final, premios, setup ni preferencia. Una prueba lo fija a nivel de tipos.

Compatibilidad de contexto: mismo jugador, la versión del plan, formato aceptado. Si la versión tiene lista fiable y el log muestra cartas mías que no están en ella, se pregunta; no se decide en silencio.

**Compuerta.** `groupIntoSeries` recibe las capturas y deriva en lectura qué series quedan fuera y por qué: duplicado sin resolver (6.5) y, en BO3, juegos ignorados (6.8). Los consumidores pasan las capturas por un único cargador compartido. Se ajustan además uno a uno: `matchRecord` (tercer contador), los textos de divulgación (`PlanAnalysis.tsx:51-57`, `SessionList.tsx:30`, `Stats.tsx:117`, `Home.tsx:308`, `DeckVersions.tsx:85`), el chip de `SeriesEntry.tsx:212`, los recuentos por `series.length` (`sessionStats.ts:51`, `exportBundle.ts:239`), el CSV (`ExportCsv.tsx:48,59`, que lee `matchLogs` directo y gana columnas de estado) y el recuento de `TestingPlanDetail.tsx:92`.

**Correcciones.** Dueño, resultado, rival y sustitución del log pasan por una sola operación del repositorio de capturas: una transacción, entrada en `corrections[]` (`{ at, field, previous, next }`), recálculo de disposición y de vínculo efectivo una sola vez, y Undo exacto. Para una serie de Live, las rutas que hoy cambian rival o resultado sin rastro (`updateSeriesContext`, `linkOpponentArchetype` de Merge Opponents, `result` editable por juego) quedan redirigidas a esa operación. No existe "descartar esta derrota". Superar un cupo no excluye partidas nuevas.

**Sustituir un log cortado por el completo.** La captura conserva su `id`: sigue siendo la misma partida. Se actualiza la huella y se vuelve a pasar la tubería. En `replacements[]` se guardan huellas (`{ at, previousHash, newHash }`), nunca otra copia del texto. Si la huella del log completo ya pertenece a otra captura, no se sobrescribe nada: se muestra el conflicto y se ofrece fusionar o conservar las dos como distintas.

### 6.4 Plan: definir la hipótesis una vez

```ts
type PrimaryMetric =
  | { kind: 'win_rate'; targetRate?: number }
  | { kind: 'first_prize_by_turn'; ownTurn: 2 | 3; order: 'first' | 'second' | 'both'; targetRate: number }

interface PlanTarget {
  archetypeId: string
  archetypeName: string
  targetMatches: number
  targetWinRate?: number
  metaWeight?: { entries: number; classifiedEntries: number }
}

interface CriteriaFreeze { at: string; byCaptureId?: string; bySeriesId?: string }
```

- **Objetivos:** manuales, o "Top N por presencia" desde un snapshot (propuesta 10, editable). Se guarda la fuente: snapshot, Play u oficial, fecha, periodo, formato. Sin snapshot no hay pesos. Un arquetipo fuera del Top N puede ser objetivo manual, sin peso.
- **Congelación (D4).** Con el primer registro computable y compatible quedan fijos: conjunto objetivo, fuente, pesos, `targetWinRate`, métrica, orden y umbral. La evidencia se guarda en `plan.criteriaFrozen`. Una vez congelado, **borrar o corregir su último juego no lo descongela**. Una ignorada, una ajena o una pendiente como primera captura no congelan nada. Siguen editables las cuotas de práctica y los textos, con su historial.
- **Duplicar.** Para cambiar lo congelado se duplica el plan sin copiar resultados, también sobre la misma versión (`duplicatePlan` hoy lo rechaza).
- **Archivar** conserva los dos vínculos, objetivos, muestra y veredicto. El plan deja de ofrecerse para capturar; su análisis se puede consultar y el plan se puede reabrir, con las mismas cifras.
- **Borrar** conserva los logs, desvincula capturas y series y se deshace con Undo, que recupera ambos vínculos.
- **Planes existentes:** conservan partidas, criterios y veredictos. Los que ya tienen partidas quedan congelados con evidencia `bySeriesId` de su primera partida.

### 6.5 Modelo de datos

**Dexie v9**, sin `upgrade()`: tabla nueva `liveCaptures` con índices `&id, logHash, planId, seriesId, capturedAt`.

```ts
interface LiveCapture {
  id: string                 // identidad estable (uuid); no depende del contenido
  logHash: string            // huella del texto normalizado; cambia si se sustituye el log
  log?: string               // única copia del texto; ausente si se exportó sin logs
  parserVersion: number
  capturedAt: string
  updatedAt: string
  planId?: string            // origen de la captura: única autoridad para Live
  seriesId?: string          // presente solo si generó un match
  gameId?: string
  distinctFromDuplicates?: boolean   // el jugador dijo que es otra partida pese a la huella
  condition: { integrity; end; takes; result }      // hechos del juego, cada uno con certeza
  owner: { status: 'mine' | 'other' | 'unresolved'; how: 'profile_name' | 'manual' }
  facts?: { order; firstAttack; firstKO; firstPrize; prizeTimeline; myPrizes }  // solo si es mío
  opponent?: { archetypeId?; proposedName?; candidates; evidence; confidence; confirmedBy }
  setupProblem?: 'yes' | 'no'        // D9: ausente = sin dato
  corrections: { at; field; previous; next }[]
  replacements: { at; previousHash; newHash }[]
}
```

Otros cambios: `testingPlans` gana `primaryMetric`, `targets[].metaWeight`, `targetSource` y `criteriaFrozen`. `MatchLog` y `SeriesRow` no cambian de forma.

**Lo que NO se guarda:** disposición, alcance, totales, tasas, progreso. Se derivan en cada lectura.

**Duplicados.** La huella detecta; el `id` identifica. Al guardar se busca la huella: si existe, se avisa y se ofrece abrir el registro o guardar como partida distinta (`distinctFromDuplicates`). Una doble pulsación no crea una segunda fila. Las importaciones anteriores no tienen huella: se comparan calculándola en memoria, sin escribir en ellas.

**Mismo log en dos dispositivos sin conexión.** Cada dispositivo crea su captura con su propio `id`, quizá en planes distintos o con correcciones distintas. Tras sincronizar habrá dos capturas con la misma huella. Regla, derivada en lectura y por tanto igual en ambos dispositivos:
- Solo una cuenta: la de `capturedAt` más antiguo (empate: `id` menor). Las demás quedan en estado `duplicate_conflict`, fuera de toda cifra y de todo plan.
- El conflicto es visible en una bandeja "Duplicates to resolve". El jugador elige cuál conservar; se le muestran las diferencias de plan y de correcciones, y nada se descarta sin su decisión.
- Ninguna de las dos pierde datos hasta que se resuelve.

**Este comportamiento no está verificado con sincronización real.** Queda descrito como diseño y con pruebas sobre datos simulados; no se afirmará que converge hasta ejecutar el escenario en la base de desarrollo.

**Backup v7:** incluye `liveCaptures`; la opción "sin logs" omite `log` y conserva hechos y huella. Una compilación anterior rechazará un backup v7. Los v1 a v6 se siguen leyendo.

**Cascadas.** Borrar una serie borra su captura en la misma transacción y Undo la restaura (mismo patrón que `aiReviews`). "Clear all data" y la retirada de datos de ejemplo incluyen la tabla.

**Nombres de Live:** `localStorage`, como lista. Siguen sin sincronizarse ni entrar en el backup.

**Copia recuperable (D11).** Antes de tocar la persistencia (etapa TL2) se crea una etiqueta de git sobre el estado previo.

### 6.6 Captura móvil

Entrada "Paste Live log" en el plan activo y en History. `/import-log` usa el mismo motor. QuickLog y la entrada manual no cambian. **Primer corte: BO1.** El BO3 manual actual se conserva tal cual (ver 6.8).

```
┌──────────────────────────────────────┐
│ ← N's Zoroark · v1.2 · T2 prize plan │
├──────────────────────────────────────┤
│ ┌──────────────────────────────────┐ │
│ │ Paste your Live log here         │ │
│ └──────────────────────────────────┘ │
│                                      │
│  W · Second · Mega Scrafty ex        │
│  First prize T3 · 4/6 taken          │
│  ───────────────────────────────     │
│  Outside targets · Saved to History  │
│                                      │
│  ▸ More details (optional)           │
│                                      │
│ ┌──────────────────────────────────┐ │
│ │              Save                │ │
│ └──────────────────────────────────┘ │
└──────────────────────────────────────┘
```

- Cada dato del resumen es un chip editable. Solo se pregunta lo imprescindible, en este orden: de quién es el log, qué deck jugó el rival, el resultado. Todo lo demás es opcional y plegado, incluido "Setup problem: Yes / No". Con muchos conflictos se puede guardar y resolver después.
- Una ignorada 0–0 muestra "Ignored · Zero-prize concession · Saved to History" y un único botón. Cero preguntas.
- **Sesión.** Solo una captura mía y computable necesita sesión: usa, o crea sin activar, una de tipo `testing` con la versión del plan, la fecha de hoy, BO1 y lugar "PTCG Live". No cambia la sesión activa ni usa el plan por defecto de la sesión. Sin plan, se usa la sesión activa si es compatible; si no, la versión de la última importación viene preseleccionada. Ignoradas, ajenas y pendientes no tocan sesiones.
- Tras guardar, el resumen del plan se actualiza sin recargar, con "Open log" y "Undo".

Textos: "Counts for the hypothesis", "Outside targets · Saved to History", "Opponent unconfirmed · Saved to History", "Ignored · Zero-prize concession", "Pending verification", "Result pending", "Other player's log", "Duplicate to resolve".

### 6.7 Analysis

Abarca la campaña, el perfil, la versión y la fuente elegidos.

**Fuente (D12).** "Live" es la vista por defecto en un plan nuevo cuando tiene alguna captura propia computable. Una ignorada, una ajena o una pendiente no cambian la vista. Los planes históricos conservan su vista actual. Una elección explícita del jugador se recuerda por plan. Cuando el indicador y el progreso de práctica usan fuentes o denominadores distintos, ambos se rotulan con su fuente y su n.

**A. Resumen.** Hipótesis, métrica principal, observado, numerador y denominador, objetivo, diferencia en pp, cobertura. Con `win_rate` sin `targetRate` no se muestra diferencia.

```
Against targets        32–15   68.09%   primary · Live logs
All computable         40–60   40.00%   47 of 100 vs targets
Outside targets         8–45   15.09%   diagnosis
Opponent unconfirmed    0 games  No data  → review
Result pending          0                 → review
```

Invariante, por separado para W, L y T: total = dentro + fuera + por confirmar. Pendientes, ignoradas, ajenas y duplicados no entran. Nota fija: "These results describe the games you chose to import. Early endings you left out can change setup, tempo and win figures."

Por matchup: W-L-T, n, WR, Wilson 95%, objetivo y diferencia en pp. El exceso sobre un cupo cuenta para el análisis y no compensa otro cupo.

**B. Evaluadores de métrica (D10).** Sin motor genérico. Cada métrica es un evaluador tipado que devuelve lo mismo:

```ts
interface MetricEvaluation {
  eligible: GameRef[]      // juegos sobre los que se pregunta
  numerator: GameRef[]
  denominator: GameRef[]
  excluded: { reason: ExclusionReason; games: GameRef[] }[]
  rate: number | null      // null con denominador cero
}
```

Evaluadores de la primera versión:

| Métrica | Éxito | Fallo | Excluido |
|---|---|---|---|
| Primer premio a T2 o T3 propio | Premio tomado a más tardar al cierre de T | Juego observado desde el inicio hasta cerrar T, sin premio a tiempo | Final temprano sin oportunidad completa · Información insuficiente · Orden no compatible |
| Primer ataque verificado a T2 propio (D9) | Ataque verificado a más tardar en T2 | Observado hasta cerrar T2 sin ataque verificado | Los mismos; una acción ambigua no es éxito ni fallo: "sin verificar" |
| Setup problem declarado (D9) | "Yes" | "No" | Sin dato |

**Cierre del turno (D7).** El cierre de T **excluye** el Checkup que le sigue. Un premio resuelto como parte del ataque de T cuenta. Un premio tomado en ese Checkup no cumple el umbral de T, y sí puede cumplir el umbral acumulado de T+1.

La tasa nunca altera el récord y no se anuncia como probabilidad sobre todas las partidas.

**C. Meta (D5).** `Σ(peso × WR) / Σ(peso)` sobre los objetivos con n ≥ 1. Se muestra el n de cada matchup, el peso cubierto, **cuánto de ese peso descansa en muestras de menos de 10 partidas**, los objetivos sin datos y los objetivos sin peso (que quedan fuera del cálculo, nombrados). Sin pesos o sin peso cubierto no se calcula. No hay intervalo. Si el snapshot permite saberlo, se muestra aparte qué parte del meta completo suman los objetivos.

**D. Comparación con baseline (D6).** Sobre la **intersección** de arquetipos con n ≥ 3 en ambas versiones, y solo si cubre al menos el 50% del peso. Los mismos pesos, normalizados sobre esa intersección, se aplican a las dos versiones. Sin pesos de meta se mantiene la comparación actual por cuotas, rotulada "practice mix", nunca como WR del meta. Antes de la comparación se avisa cuando las dos versiones difieren en selección o cobertura.

**Acceso a los registros.** Cada cifra enlaza a History con filtros por URL que reproducen el cálculo: plan, fuente, alcance, arquetipo, orden, umbral y estado de evaluación. Pulsar "2/3" abre exactamente los tres juegos evaluables; los excluidos se consultan con su motivo.

### 6.8 BO3 con un juego 0–0 (D1)

La regla 0–0 se mantiene dentro de un BO3:
- History conserva el resultado original del match.
- Para el análisis se retiran los juegos ignorados. Si quedan dos victorias válidas del mismo lado, el match cuenta **una vez**. Si el resultado depende del juego ignorado, el match queda **fuera del récord y del progreso**: no se fabrica un empate ni se convierte en BO1.
- Los juegos válidos conservan sus eventos, con el denominador identificado.

Esto es una función pura (`analyzeSeriesWithIgnoredGames`) con sus pruebas desde TL2. La **captura** de un BO3 desde Live llega en una etapa posterior (TL6); hasta entonces la captura nueva es BO1 y el BO3 se registra a mano como hoy.

### 6.9 Pausa de AI Review

Una constante `AI_REVIEW_PAUSED = true` oculta "Review with AI" en juegos sin revisión y el inicio de revisiones nuevas en Settings. Las revisiones existentes se abren y se leen. Parser v2, anonimización, tabla, backups y funciones del servidor no se tocan. Nota para cuando M6 se reanude: los juegos nacidos de una captura no llevan `gameLog`; el constructor de la revisión tendrá que leer el texto de la captura.

---

## 7. Decisiones estadísticas

| Tema | Decisión |
|---|---|
| Unidad | Récord por serie. Eventos y ritmo por juego. Cada cifra dice su unidad |
| WR | `W / (W + L + T)` |
| Intervalo | Wilson 95% sobre W de n, descriptivo. No corrige selección ni dependencia |
| n = 0 | "No data". Nunca 0% ni 50% |
| Muestra pequeña | n < 10 marcado, también con 100% |
| Ponderado | n ≥ 1 por matchup, sin intervalo, con peso sostenido por muestras pequeñas a la vista |
| Baseline | Intersección con n ≥ 3 por lado y 50% de peso; mismos pesos normalizados |
| Diferencias | En puntos porcentuales, observado menos objetivo |
| Datos ausentes | Nunca derrota, empate ni cero. Invalidan solo la métrica que depende de ellos |
| Agregación | Sumar conteos y después calcular |

---

## 8. Etapas

Cada etapa deja la app usable y termina con `yarn test`, `yarn build` y `yarn lint` comparado con la línea base de 18 errores.

| Etapa | Contenido | Estado de aprobación |
|---|---|---|
| TL0 | Rama `feature/testing-lab-v2` desde `feature/m3-meta-intelligence`. Pausa de AI Review. Los dos logs del anexo como fixtures literales | Aprobada |
| TL1 | `src/live/`: pasos 1 a 8 de la tubería, huella | Aprobada |
| TL2 | Persistencia: `liveCaptures`, Dexie v9, repositorio de capturas, disposición, vínculo efectivo, reparación, duplicados, congelación, BO3 con juego ignorado (función), backup v7, restore | **Reglas cerradas en este documento**; etiqueta de git antes de empezar |
| TL3 | Captura móvil BO1, entradas en plan y History, sesión automática, archivo en History | |
| TL4 | Formulario del plan: métrica principal, Top N con pesos, congelación, duplicar, archivar y reabrir | |
| TL5 | Analysis: partición, objetivo frente a observado, evaluadores, ponderado, baseline, filtros de History | |
| TL6 | Captura de BO3 desde Live | |
| TL7 | Reducción de Limitless (sección 11) | Pendiente de acotar |
| TL8 | Regresión completa, Chrome con datos aislados, documentación, v1.11.0 | |

---

## 9. Pruebas de aceptación

Las de `LGS_Testing_Lab_v2.md` (sección 8 y regresiones de la selección manual) más las siete de la revisión:

1. 100 juegos con 40–60 global y 32–15 dentro. Se añaden dos concesiones 0–0 de distinto ganador, en T1 y T6: siguen siendo 100 computables y 47 dentro, sin ninguna pregunta. Un log incompleto sin tomas visibles queda pendiente.
2. BO3 con una victoria válida y una victoria por concesión 0–0: History conserva el resultado original y el análisis no suma victoria de match. Otra serie con dos victorias válidas y una derrota por concesión 0–0: una victoria de match y solo dos juegos computables.
3. Archivar, consultar y reabrir un plan conserva exactamente 32–15 y los registros que lo explican. Borrar y deshacer recupera los vínculos. Un vínculo efectivo obsoleto hacia otro plan no duplica el registro tras restore.
4. Corregir el rival de pendiente a objetivo mueve una fila y conserva el total. Una ignorada con rival objetivo sigue excluida tras reparar vínculos. Sustituir un log truncado, volver a pegar el completo y sincronizar no suma dos partidas.
5. Una habilidad seguida de concesión no genera un primer ataque confirmado. Un KO por veneno en el Checkup posterior a T2 no es éxito al cierre de T2. Un KO resuelto durante el ataque de T2 sí lo es si se toma premio.
6. Cinco juegos con orden compatible (dos éxitos, un fallo, un final temprano, uno sin datos) dan 2/3. Pulsar "2/3" abre exactamente los tres evaluables; los dos excluidos se consultan con su motivo; los filtros de History reproducen el cálculo.
7. Flujo móvil medido en dos casos: pegar y guardar con perfil conocido, y con rival ausente del catálogo. Se informan las preguntas necesarias y el tiempo realmente observado.

Catálogo: los logs A y B se prueban con la semilla real incompleta (se acepta una sugerencia sin ID) y con un catálogo que incluye los arquetipos (se exige evidencia discriminante).

**Fixtures sintéticos (D8).** El desarrollo no espera a los logs que faltan. Los fixtures inventados van marcados como sintéticos; los finales no reconocidos quedan como desconocidos; y la entrega lista qué patrones siguen sin verificar con un log real (derrota, concesión propia, victoria por seis premios, mulligan, deck-out, tiempo).

---

## 10. Riesgos y límites de lo verificable

| Riesgo | Tratamiento |
|---|---|
| Solo hay redacción real de un final: concesión del rival | Fixtures sintéticos identificados; finales no reconocidos = desconocido, nunca derrota; lista de patrones sin verificar en la entrega |
| Sincronización real nunca verificada (v4 a v8) y ahora una tabla nueva | Datos aislados. El comportamiento con dos dispositivos se describe y se prueba simulado; no se declara validado |
| Rendimiento móvil | Se mide en el navegador a 390 px y se informa lo observado; no se declara validado en un teléfono real |
| Catálogo desactualizado | Sugerencia sin ID; la partida queda "por confirmar" |
| Backup v7 ilegible para compilaciones anteriores | Aceptado y documentado |
| Hechos guardados con un parser que luego mejora | `parserVersion` por captura; reanálisis solo explícito y con vista previa |

---

## 11. Reducción de Limitless

Decisión de Mario (2026-12-22): Limitless pasa a ser **exclusivamente un proveedor de contexto competitivo para Testing Lab**. La prioridad absoluta es el testing personal.

**Lo que se ofrece:**
- El Top 10 del meta relevante, con su porcentaje de representación.
- Los últimos torneos relevantes, cada uno con su Top 10.

**Lo que se preserva sin cambios:**
- Los snapshots inmutables que usan las hipótesis, con los pesos originales del meta.
- El catálogo completo de arquetipos, para identificar rivales. **La identificación automática no se limita al Top 10**: un rival fuera del Top 10 se sigue reconociendo si está en el catálogo.

**Lo que se pausa, sin borrar:**
- El desarrollo de la exploración competitiva avanzada (matriz de matchups, tendencias, páginas de arquetipo, benchmark global, explorador de torneos completo, importación oficial manual). El código funcional se conserva por si sirve más adelante; se retira de la navegación principal igual que AI Review, con una constante de pausa.
- Las descargas que solo alimentaban esas pantallas dejan de lanzarse por defecto.

**Regla de diseño:** se reutiliza lo existente. Nada de lo que hoy funciona se elimina, y ningún snapshot ni plan guardado cambia.

El detalle (qué endpoints dejan de pedirse por defecto y qué pantallas quedan visibles) se fija con la auditoría del módulo al planificar la etapa TL7. No bloquea TL0 a TL6.

---

## 12. Cambios respecto al borrador

| Tema | Borrador | Ahora | Origen |
|---|---|---|---|
| Orden de la tubería | Identificar rival antes de la elegibilidad (diagrama) | Elegibilidad primero; una 0–0 no pregunta nada | Corrección 1 |
| Estado | Un enum de elegibilidad por serie | Hechos independientes por juego; la disposición se deriva | Corrección 1 |
| Dónde vive la captura | Campos en la fila del juego | Tabla `liveCaptures` | Correcciones 1 y 3, D3 |
| Resultado ausente | Ampliar el tipo del resultado del juego | La captura sin resultado no genera juego | Corrección 1 |
| Origen | `capturePlanId` **o** `testingPlanId` | Una autoridad por tipo de registro | Corrección 2 |
| Vínculo efectivo | Según el alcance | Computable, compatible y dentro de objetivos | Corrección 2 |
| Congelación | Derivada de tener partidas | Evidencia guardada; no se revierte sola | Corrección 2, D4 |
| Identidad | `id` derivado de la huella | `id` estable; la huella solo detecta | Corrección 3 |
| Dos dispositivos | "Convergen" | Conflicto detectado y resuelto por el jugador; sin verificar con sync real | Corrección 3 |
| Ataque | También "última acción del turno" | Solo evidencia explícita; lo demás es ambiguo | Corrección 4 |
| Confianza del arquetipo | Alta con candidato único | Alta solo con evidencia discriminante | Corrección 4 |
| 0–0 en BO3 | Solo BO1 | También en BO3; captura BO3 en etapa posterior | D1 |
| Logs ajenos | Colgados de una sesión mía | Archivados sin sesión, versión ni plan | D3 |
| Baseline | Pesos del plan | Intersección n ≥ 3, 50%, pesos normalizados | D6 |
| Cierre de turno | Incluía el Checkup | Excluye el Checkup | D7 |
| Consistencia | Una métrica | Dos métricas; setup con Sí / No / Sin dato | D9 |
| Métricas | Evaluador "preparado para más" | Evaluadores tipados con referencias a juegos | D10 |
| Vista por defecto | Live si hay capturas | Live en planes nuevos con capturas computables; elección recordada | D12 |
| Limitless | Sin cambios | Reducción, por acotar | Mensaje del 2026-12-22 |
