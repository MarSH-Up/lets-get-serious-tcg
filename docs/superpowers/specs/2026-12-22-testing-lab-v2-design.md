# Testing Lab v2: logs seleccionados de Live, hipótesis y evidencia

Estado: **borrador para aprobación de Mario** · 2026-12-22
Fuente: `LGS_Testing_Lab_v2.md`, revisión 3 (22 de diciembre de 2026), más el encargo que la acompaña. Sustituye lo especificado antes sobre importación de logs y evaluación de hipótesis. Donde este documento y aquel difieren, la diferencia está listada en la sección 11 y espera decisión.

Idioma: este documento va en español porque lo aprueba Mario. El código, los identificadores y los textos de la interfaz siguen en inglés (restricción vigente de la spec de arquitectura). `PLAN.md` y `DATA_MODEL.md` se actualizan en inglés.

---

## 1. Intención

En Pokémon TCG Live los rivales no representan el meta de un Regional. Mario quiere pegar las partidas que él elige, que LGS extraiga del log todo lo que tiene valor competitivo y que decida por sí solo, con reglas fijadas de antemano, si cada partida cuenta para la hipótesis que está probando. El resultado que busca es poder separar "voy 40–60" de "voy 32–15 contra lo que me importa".

Testing Lab pasa a ser el centro de la aplicación. AI Review (M6) y M7 quedan en pausa.

### Objetivos
- Pegar, revisar un resumen y guardar, sin campos obligatorios en el caso claro. Meta: menos de 10 segundos de interacción.
- Extracción determinista del log, sin modelo, sin red, sin clave y sin el archivo de cartas.
- Clasificación automática contra los objetivos del plan, ciega al resultado.
- Estadísticas por hipótesis donde cada cifra declara su denominador, su criterio de elegibilidad y lo que dejó fuera.
- Cada cifra abre las partidas que la componen.

### No objetivos
- Registrar todas las partidas de Live, estimar las omitidas, o un filtro de "partida avanzada".
- Predecir el resultado en un Regional, medir la frecuencia real de bricks o atribuir causalidad a una carta.
- Sistema multiusuario. Experimentos A/B.
- Extraer reglas de la hipótesis escrita en lenguaje libre.
- Firmas de arquetipo a partir de decklists descargadas (posible mejora posterior).
- Cambios en el parser v2, en la anonimización o en el servicio de AI Review.

### Anti-objetivos (fracaso aunque "funcione")
- Que el alcance de una partida dependa de haber ganado o perdido.
- Un premio desconocido contado como cero, o un dato ausente convertido en valor.
- Una concesión 0–0 sumando en cualquier total, racha, progreso o denominador.
- Partidas de otra persona en mis números.
- Dos copias del log, o métricas agregadas guardadas que puedan quedar obsoletas.
- Que una mejora del parser, del meta o de los alias cambie en silencio la muestra pasada.
- Debilitar la anonimización existente.

---

## 2. Restricciones

| Área | Restricción |
|---|---|
| Stack | React 19, TypeScript estricto, Vite 8, Dexie, Zod 4. Yarn 1. Sin dependencias nuevas |
| Lógica | Funciones puras y deterministas, comprobables fuera de React. Una sola implementación de cada métrica, en `src/stats/` |
| Persistencia | Sin `upgrade()` que transforme datos (regla de Dexie Cloud). Solo índices y tablas declarados. Los hechos de un juego no se recalculan ni se reescriben en segundo plano: rompería el Undo exacto y marcaría como desactualizadas las revisiones de IA. La única reparación automática permitida es la del vínculo al plan (sección 6.3), determinista e idempotente como la reconciliación de M1 |
| Sync y backup | Misma política que el resto de datos personales. Ningún log sale del dispositivo salvo por sync y backup propios. Nada a consola ni analítica |
| Móvil | Primero 390 px, 100% de la funcionalidad, lenguaje bento existente |
| Compatibilidad | QuickLog, entrada manual, importaciones anteriores, BO3 y backups v1 a v6 siguen funcionando |
| Entrega | No desplegar, no escribir en producción, no publicar logs |
| Idioma de la interfaz | Inglés |

---

## 3. Auditoría del estado actual

Punto de partida comprobado el 2026-12-22 en `feature/m3-meta-intelligence` (contiene M1 a M6; `main` sigue en v1.4.0; sin remoto): v1.10.0, Dexie v8, backup v6. `yarn test` 2604/2604, `yarn build` correcto, `yarn lint` con 18 errores y 1 warning previos (13 en `Stats.tsx`; ninguno en `src/ai`, `server`, `shared`, `api`). Hay 7 archivos de documentación de M6 sin commitear.

### 3.1 Los dos logs reales contra los parsers de hoy

| | Parser v1 (`src/utils/ptcgLiveLog.ts`, el que usa Import) | Parser v2 (`src/ai/parser/parseGameLogV2.ts`, solo AI Review) |
|---|---|---|
| Log A (Markdown `**`, `&#x20;`, `&#xA0;`, `\`) | No encuentra jugadores. Nada extraído | No encuentra jugadores. Nada extraído |
| Log B, resultado | `null`: la última línea no lleva punto final | Desconocido, por lo mismo. Marca el log como truncado |
| Log B, mano inicial | `["⁠  ⁠7 drawn cards."]` (incorrecta) | Desconocida |
| Log B, premios | 5 y 4, correcto | 5 y 4, pero degradados a "inferido, cota inferior" |
| Log B, sublíneas `•⁠` | Contaminan la lista de cartas vistas | Las trata como viñetas de cartas: se pierden robos nominales y Pokémon del rival |
| Log B, líneas sin leer | n/d | 4, entre ellas `X was discarded from Y's Z.` y la línea final |
| Arquetipo sugerido | Ninguno en ambos | n/d |

Además, los logs reales terminan con `Opponent conceded. <nombre> wins.`: la palabra "Opponent" es literal. Los dos fixtures de `evals/` usan otra redacción (`player-02 conceded.` y `player-01 wins.` en líneas separadas), que no coincide con Live.

### 3.2 Qué hay y qué se reutiliza

| Pieza | Estado | Decisión |
|---|---|---|
| Parser v1 | Sin normalización, premios desconocidos = 0, inventa "first" si falta el orden, no guarda la concesión | Se retira del flujo de importación. Se conservan `basePokemonName` y `unseenFromDeck` si siguen en uso |
| Parser v2 | Buena gramática de líneas (`LINE_PATTERNS`, exportada) y modelo de certeza `observed / inferred / unknown`. Pero anonimiza de raíz: sustituye nombres, borra líneas y cartas, corta en un máximo de eventos y no guarda referencias a líneas | **No se toca.** Se reutiliza su tabla de patrones como punto de partida y su modelo de certeza |
| `groupIntoSeries` (`src/utils/series.ts:149`) | Único punto por el que pasan Home, Stats, DeckVersions, History, Sessions, Testing Lab, Benchmark, herramientas de IA y el resumen del export. `finalized` es la única compuerta | Aquí se aplica toda exclusión nueva |
| `seriesRepo` | Transaccional, listas blancas, Undo exacto por instantánea completa de fila y juegos | Se amplía con captura de Live y correcciones auditadas |
| `planStats`, `matchStats`, Wilson | Récord por serie, Wilson 95% sobre W de W+L+T, `small` con n < 10, n = 0 es "No data" | Se amplían. `targetWinRate` existe pero no lo lee ninguna estadística ni pantalla |
| Comparación con baseline | Por matchup, sobre objetivos, y ajustada con pesos = cuotas de práctica, n ≥ 3 por lado, peso cubierto ≥ 50% | Se conserva. Ver decisión D6 |
| Snapshots (M4) | Inmutables. `archetypes[].entries` y `coverage.classifiedEntries`; la cuota no se guarda, se calcula. `metaTargets` ya corta por Top N | Se reutiliza para "Top N por presencia". Los pesos pasan a guardarse en el plan |
| Catálogo de arquetipos | Fila = `id, name, icons (1 o 2 sprites), source`. Semilla de 25 de agosto de 2026; el resto llega por sync de Limitless. No hay firma de cartas por arquetipo | La identificación trabaja con nombre e iconos. Sin entrada para Alakazam ni Mega Scrafty ex en la semilla |
| Bloqueo del plan | Solo `deckId` y `deckVersionId`, al tener series. Objetivos siempre editables | Se amplía (sección 6.4) |
| Sesiones | Una serie exige una sesión. Importar exige una sesión activa | Captura con sesión automática (sección 6.6) |
| Nombre de Live | `localStorage` (`ptcg_live_username`), un solo nombre, ni sync ni backup | Pasa a ser una lista en el mismo sitio |
| Duplicados | No hay ninguna detección. Existe `src/ai/reviews/hash.ts` (sha256) | Se reutiliza el hash |
| AI Review | Completo y apagado | Se oculta la entrada a revisiones nuevas; lo existente se conserva y se lee |

---

## 4. Análisis de brechas

| # | La especificación pide | Hoy | Trabajo |
|---|---|---|---|
| G1 | Leer Markdown, entidades HTML, NBSP, U+2060, viñetas, CRLF, apóstrofos, punto final opcional | Ningún parser lee el log A; ambos fallan el final del B | Normalizador nuevo con referencia a la línea original |
| G2 | Perspectiva: dueño del log frente a perfil activo | "No encontrado" es un aviso | Resolución por perfil y por información privada; pregunta o archivo aparte |
| G3 | Cronología con turno global, turno propio, fase, tipo y líneas fuente | v2 tiene eventos sin líneas ni turno propio | Cronología nueva |
| G4 | Primer ataque, primer KO, primer premio por lado, ritmo por turno | No existe | Hechos derivados nuevos |
| G5 | Dos registros de premios, con procedencia por carta | Un contador y una lista de nombres | Modelo nuevo |
| G6 | Regla de concesión 0–0, con "desconocido ≠ cero" | La concesión no se guarda; premios desconocidos son 0 | Elegibilidad guardada al importar |
| G7 | Arquetipo con ID, candidatos, evidencia y confianza | Mejor coincidencia de iconos, empates según el orden del catálogo, confianza fija `certain` | Identificador nuevo |
| G8 | Origen de captura separado de la pertenencia efectiva | Solo `series.testingPlanId` | Campo de origen nuevo |
| G9 | Estados: incluida, fuera, por confirmar, ignorada, pendiente | Solo "off-plan" dentro del plan | Estados nuevos y compuerta |
| G10 | Objetivos y criterios congelados al primer log computable | Objetivos editables siempre | Bloqueo ampliado |
| G11 | Métrica principal estructurada (WR o ritmo) | Solo texto libre | Campo nuevo en el plan |
| G12 | Top N por presencia con pesos conservados | Top N solo dentro del reparto por presupuesto; pesos no guardados | Selector y pesos en el objetivo |
| G13 | Partición total / objetivos / fuera / por confirmar | "Overall" y "Off-plan" | Estadística nueva |
| G14 | Objetivo de WR por matchup frente a observado | `targetWinRate` sin uso | Mostrarlo con diferencia en pp |
| G15 | WR ponderado por meta con cobertura | No existe | Estadística nueva |
| G16 | Tasa de ritmo con cuatro categorías | No existe | Estadística nueva |
| G17 | Cada cifra abre sus partidas | History no filtra por plan ni por URL | Filtros por URL en History |
| G18 | Correcciones auditadas de dueño, resultado y rival | Resultado editable sin rastro; campos de importación protegidos | Ruta de corrección nueva |
| G19 | Duplicados aunque cambie el formato; doble pulsación | Nada | Hash del texto normalizado |
| G20 | Cero campos obligatorios | Setup, brick, rival y, en derrota, causa y evitabilidad son obligatorios | Opcionales para capturas de Live |
| G21 | Importar desde el plan y desde History | `/import-log` solo desde menús y Home | Entradas nuevas |
| G22 | Pausar AI Review | Botón visible en History, sección en Settings | Ocultar lo nuevo, conservar lo existente |

---

## 5. Enfoques considerados

### 5.1 Motor de lectura del log

| Opción | Descripción | A favor | En contra | Decisión |
|---|---|---|---|---|
| A | Ampliar el parser v2 | Un solo parser | v2 existe para anonimizar: borra líneas y cartas, corta eventos, sin referencias a líneas. Añadirle un "modo local" pone en riesgo las ~40 correcciones de anonimización y cambia el hash de las revisiones guardadas | Descartada |
| **B** | **Motor local nuevo en `src/live/`**, que parte de la tabla de patrones de v2 | Fidelidad completa, líneas fuente, sin tocar la anonimización. v2 y sus pruebas quedan intactos | Dos lectores del mismo formato hasta que M6 se reanude | **Elegida** |
| C | Capa encima de la salida de v2 | Menos código | Hereda las pérdidas de v2; no puede cumplir "conserva original y referencias a líneas" | Descartada |

Consecuencia aceptada de B: mientras M6 esté en pausa, v2 seguirá sin leer logs con formato Markdown. Cuando M6 se reanude, v2 podrá recibir el texto ya normalizado; no es trabajo de ahora.

### 5.2 Dónde viven los hechos extraídos

| Opción | Descripción | En contra | Decisión |
|---|---|---|---|
| 1 | Derivar todo del log en cada lectura | Un backup exportado sin logs perdería la elegibilidad: una 0–0 ignorada volvería a contar. Una mejora del parser cambiaría la muestra pasada en silencio | Descartada |
| **2** | **Hechos compactos por juego guardados al importar; cronología completa derivada del log al consultarla** | Hay que versionar los hechos (`parserVersion`) | **Elegida** |
| 3 | Tabla aparte de eventos | Más superficie de sync, backup y borrado en cascada sin beneficio | Descartada |

Los hechos por juego no son métricas agregadas: son lo que el log dice de ese juego. Ningún total, tasa o progreso se guarda. El log sigue guardado una sola vez, en `matchLogs.gameLog`.

### 5.3 Pertenencia al plan

Se sigue la especificación para las capturas de Live: el origen va en un campo propio (`capturePlanId`) y `series.testingPlanId` se escribe solo cuando la partida cuenta para la hipótesis.

Hay que ser preciso con lo que eso implica, porque hoy el campo significa otra cosa: "registrada dentro del plan". QuickLog y la entrada manual enlazan cada partida al plan sea cual sea el rival, y `planStats` calcula "Overall" y "Off-plan" con todos esos miembros (`src/stats/planStats.ts:129,138,267`). QuickLog y la entrada manual no cambian, así que el campo conserva ese significado para las entradas manuales.

Para que no haya dos verdades, **el alcance nunca se lee del campo: se deriva en cada lectura**. Una serie pertenece a la campaña si `capturePlanId` o `testingPlanId` apuntan al plan, y su alcance sale de `classifyScope` con el rival guardado y los objetivos congelados. Esa función es la única autoridad para todas las estadísticas. `testingPlanId` se mantiene al día en cada escritura y se repara en la reconciliación (sección 6.3), pero ninguna cifra depende de que esté bien.

Lo que sí cambia de código, por tanto: `planStats`, el bloqueo del plan y el recuento de miembros del formulario (hoy cuentan por `testingPlanId`; un plan con solo capturas fuera de objetivos parecería vacío).

---

## 6. Diseño

### 6.1 Tubería de lectura (`src/live/`, funciones puras)

```
texto pegado
  → normalize()        copia limpia + mapa a líneas originales
  → splitGames()       una entrada por partida, sin fusionar
  → resolvePerspective() dueño del log, rival, cómo se supo
  → buildTimeline()    eventos con turno global, turno propio, fase, líneas
  → deriveFacts()      orden, final, premios, primer ataque, primer KO, ritmo
  → identifyOpponent() ID canónico o candidatos, evidencia, confianza
  → eligibility()      computable / ignorada / pendiente
```

Ninguna de estas funciones conoce el plan, sus objetivos ni el resultado esperado.

**Normalización.** Sobre una copia: quita `**` y `\` de Markdown, decodifica entidades HTML numéricas y con nombre a texto plano (nunca se renderiza HTML), convierte NBSP y caracteres de formato (U+2060 incluido) en espacios, unifica CRLF, apóstrofos curvos y rectos, y acepta punto final ausente. Distingue dos niveles de sublínea (`- ` o `•⁠ ` para efectos; `• ` con sangría para listas de cartas). El original no se modifica y cada línea limpia recuerda su número de línea original.

**Varias partidas pegadas.** Se separan por cabeceras `Log N` y por una segunda sección `Setup`. Cada una se procesa y se guarda como registro independiente. Nunca se agrupan en un BO3 por haberse pegado juntas, tampoco en `/import-log`, que hoy lo hace solo (`src/pages/ImportLog.tsx:144`). Con dos o tres partidas pegadas aparece un interruptor, apagado por defecto: "These are games of one best-of-three match". Solo está disponible si el contexto admite BO3 (plan `bo3` o `mixed`, sesión BO3, o sin plan). Encendido, se guarda una serie BO3 por la ruta de series que ya existe (ver D1). Un único juego pegado en un plan solo `bo3` es contexto incompatible: se guarda en History con su origen y no entra en el plan.

**Perspectiva.** El dueño del log es el lado con información privada: mano inicial listada y robos con nombre de carta. Si el dueño coincide con alguno de mis nombres de Live, soy yo. Si no coincide, se pregunta "¿De quién es este log?" con dos salidas: "Es mío" (añade el nombre a mis nombres de Live) o "De otra persona" (se archiva aparte, sección 6.3). Nunca se asume que soy el ganador, quien lanzó la moneda o el primer nombre. La línea `Opponent conceded.` se lee desde la perspectiva del dueño.

**Cronología.** Cada evento: `side`, `globalTurn`, `ownTurn` del actor, `phase` (`setup | turn | checkup | between_turns`), `type`, `cards`, `count`, `lines` (números de línea originales), `certainty`. Reglas:
- Pokémon Checkup no abre turno.
- Un turno propio se cierra con la siguiente cabecera de turno. Lo ocurrido en el Checkup posterior queda marcado `between_turns` y conserva cuántos turnos propios llevaba cada lado (ver D7).
- Una línea `used X` es ataque solo si lleva daño explícito (`on ... for N damage`) o si es la última acción propia de un turno que termina sin `ended their turn`. En otro caso queda como `use` sin clasificar. Así "Trade", "Run Errand" o "Psychic Draw" no cuentan como ataques y "Powerful Hand" sí.
- El daño se toma de la línea del ataque; el desglose (`Damage breakdown`) se adjunta y no se suma otra vez.
- KO y premios se atribuyen por lo que dice la línea (`X's Y was Knocked Out!`, `X took N Prize cards.`), nunca al dueño del turno.
- Las líneas de contadores de daño llevan a veces el dueño equivocado en Live (ocurre en los dos logs del anexo: `OpponentBeta put 28 damage counters on OpponentBeta's Talonflame ex`, y la carta es de PlayerBeta). Se guarda el evento con el dueño marcado como dudoso; no se usa para atribuir cartas a un lado.
- Si el inicio está cortado, no se numera T1: los turnos quedan sin número y las métricas que dependen de él dicen "información insuficiente".
- Una línea que no se reconoce se conserva como evento sin clasificar, con su texto y su línea. Es un dato local; no hay nada que anonimizar aquí.

**Hechos derivados por juego.** Orden de salida (validado contra el primer turno visible; si se contradicen, el campo queda marcado dudoso), resultado, condición de final (`concession | prizes | other_confirmed | unknown`) y si el log está íntegro por el principio y por el final, turnos globales y propios, primer ataque verificable por lado, primer KO, primer premio por lado con turno propio y global, quién tomó primero, premios por turno y diferencial. Cada hecho lleva `{ value, source }` con `source` en `observed | inferred | manual | unknown`. Ausencia de final no se lee como derrota.

**Premios.** Dos registros distintos:
1. *Tomas*, de ambos lados: evento `took a Prize card` / `took N Prize cards`, con las líneas `X was added to <receptor>'s hand` que le siguen, del mismo receptor y hasta N. `A card was added` es identidad oculta. Robos, búsquedas, cartas devueltas a la mano, KO o `4 Prize cards: 240 damage` no son tomas.
2. *Mis seis premios iniciales*, como multiconjunto de seis espacios sin posición, cada uno con procedencia: `observed_on_take`, `declared`, `deduced_unique` o `unknown`. Si algún efecto pudo cambiar la zona de premios, las obtenidas se separan de las iniciales y se marca el supuesto. Una concesión no completa los seis. No se deduce nada restando la decklist. El jugador puede completar los que falten en una acción opcional, validada contra la lista si es fiable.

**Elegibilidad** (se decide antes de mirar el plan o el rival):

| Evidencia | Estado |
|---|---|
| Concesión confirmada, log íntegro de Setup a concesión, eventos de premios legibles, cero tomas de ambos | `ignored_zero_prize_concession` |
| Concesión y al menos una toma de cualquiera | `computable` |
| Concesión y no se puede confirmar ni cero ni una toma (inicio cortado, tramo ilegible) | `pending_verification` |
| Otro final confirmado, con o sin premios | `computable` |
| Sin resultado | `pending_result` |
| Dueño distinto del perfil | `other_owner` |

Cuenta el historial acumulado de tomas: reponer la zona después de tomar no devuelve el juego a 0–0.

**Duplicados.** Huella sha256 del texto normalizado (sin espacios sobrantes ni formato). Los ids de la serie y del juego de una captura se derivan de la huella, de modo que el mismo log guardado dos veces (doble pulsación, o dos dispositivos sin conexión) es la misma fila y converge al sincronizar en lugar de contarse dos veces. Si la huella ya existe se avisa y se ofrece abrir el registro o "Save anyway as a different game", que añade un sufijo al id. Las importaciones anteriores tienen log pero no huella: se comparan calculando su huella en memoria en el momento de comprobar, sin escribir nada en ellas.

### 6.2 Identificación del rival

Entrada: los Pokémon que el rival mostró **con acciones propias**, cada uno con la fuerza de su señal:

| Señal | Peso |
|---|---|
| Evolucionó a él, o atacó con él | Fuerte |
| Usó su habilidad | Media |
| Lo jugó a banca o activo | Débil |
| Solo fue su Pokémon de apertura | Muy débil |
| Mencionado como objetivo, descarte o daño | No cuenta |

Se compara contra todo el catálogo (nombre e iconos de cada arquetipo, tolerando el orden de palabras de los slugs: `ursaluna-bloodmoon` casa con "Bloodmoon Ursaluna ex"). Devuelve candidatos ordenados, la evidencia con sus líneas y una confianza cualitativa:
- **Alta:** un único mejor candidato, todos sus iconos cubiertos por señales fuertes. Se rellena solo.
- **Media:** mejor candidato único, pero con iconos sin cubrir o con una variante más específica que comparte su señal. Se preselecciona y pide un toque de confirmación.
- **Baja o empate:** se pregunta "¿Qué deck jugó tu rival?" con los candidatos y "No sé".
- **Sin coincidencia en el catálogo:** se propone el nombre observado (el atacante evolucionado más característico, por ejemplo "Mega Scrafty ex") sin forzar un ID. Queda "por confirmar" hasta que el jugador elija o cree el arquetipo. Nunca se etiqueta como rogue.

No hay reglas escritas para nombres de usuario ni para los decks de los ejemplos. Limitación asumida: el catálogo no sabe de ataques ni de entrenadores; "Outlaw Leg" aparece como evidencia mostrada, no como criterio.

### 6.3 Tres decisiones independientes

| Eje | Dónde se guarda | Regla |
|---|---|---|
| Contexto | `series.live.capturePlanId` y `series.live.source` | Desde el plan activo, ese plan. Desde History, el plan elegido explícitamente o el de la sesión compatible. Sin plan, ninguno. Nunca se busca entre planes después de conocer el resultado |
| Alcance | Derivado; `series.testingPlanId` se escribe solo si es "incluida" | Función pura (abajo) |
| Resultado y eventos | `matchLogs.live` por juego, `series.live.eligibility` | Cada dato se comprueba por separado |

```ts
type Scope = 'included' | 'outside_targets' | 'opponent_pending'

function classifyScope(input: {
  contextCompatible: boolean
  opponentArchetypeId: string | null
  frozenTargetIds: ReadonlySet<string>
}): Scope | 'incompatible'
```

La firma no admite resultado, duración, turno final, premios, setup ni preferencia. Una prueba lo fija a nivel de tipos.

Compatibilidad de contexto: mismo jugador, la versión del plan, formato aceptado por el plan. Si la versión del plan tiene lista de cartas fiable y el log muestra cartas mías que no están en ella, se avisa y se pregunta si es otra versión; no se decide en silencio.

Textos de la interfaz: "Counts for the hypothesis", "Outside targets · Saved to History", "Opponent unconfirmed · Saved to History", "Ignored · Zero-prize concession", "Pending verification", "Result pending", "Other player's log".

**Compuerta.** `groupIntoSeries` recibe un estado nuevo, `excluded`, con su motivo (`ignored_zero_prize_concession | pending_verification | pending_result | other_owner`) y `finalized: false`. Con eso quedan fuera de los resultados de Home, Stats, DeckVersions, Sessions, Benchmark, herramientas de IA y el resumen del export sin tocar cada consumidor. No lo heredan y se ajustan uno a uno:
- `matchRecord` (`src/stats/matchStats.ts:33-36`): tercer contador, para no presentarlas como "needs attention".
- Textos de divulgación: `PlanAnalysis.tsx:51-57`, `SessionList.tsx:30`, `Stats.tsx:117`, `Home.tsx:308`, `DeckVersions.tsx:85`.
- Chip de estado: `src/components/SeriesEntry.tsx:212`.
- Recuentos por `series.length`: `src/utils/sessionStats.ts:51`, `src/utils/exportBundle.ts:239`.
- Lecturas directas de `matchLogs`, que no pasan por la compuerta: el CSV (`src/pages/ExportCsv.tsx:48,59`, `src/utils/exportCsv.ts:69`), que gana columnas de estado y alcance, y el recuento de juegos de la sesión en `TestingPlanDetail.tsx:92`.
- Herramientas de IA: `src/ai/tools/personalTools.ts:164,229,317` (en pausa; se ajusta el mapeo para que no falle).

**Reparación del vínculo.** Restaurar un backup o sincronizar puede dejar un `testingPlanId` que ya no corresponde al rival guardado (la fusión conserva campos locales que el backup no trae, `src/db/restore.ts:27-30,73`). La reconciliación que ya corre al arrancar, tras sincronizar y tras restaurar gana un paso: para cada captura de Live, pone o quita `testingPlanId` según `classifyScope`. Es determinista, así que dos dispositivos llegan al mismo valor, y no crea ni borra registros. Mientras tanto las cifras ya son correctas, porque no leen ese campo.

**Correcciones.** Hoy el rival y el resultado ya se pueden cambiar sin rastro ni recálculo: `updateSeriesContext` (`src/db/seriesRepo.ts:374`), el enlace masivo de Merge Opponents (`linkOpponentArchetype`, `:540`) y `result` en la lista editable por juego (`:44`). Para una serie de Live esas tres rutas, y la nueva de dueño, pasan por el mismo código dentro del repositorio, de modo que ninguna pantalla pueda saltárselo: una transacción, entrada en `corrections[]` (`{ at, field, previous, next }`), recálculo de elegibilidad y de `testingPlanId` una sola vez, y Undo exacto.

Una captura en `pending_verification` se resuelve de dos formas: confirmando a mano si alguien tomó un premio, o pegando el log completo. Lo segundo sustituye el log del mismo registro (sigue habiendo una sola copia), vuelve a pasar la tubería, queda anotado en `corrections[]` con `field: 'log'` y recalcula una sola vez. Solo se acepta si el log nuevo contiene al anterior y es de los mismos jugadores. No existe "descartar esta derrota". Superar un cupo no excluye partidas nuevas. Borrar o archivar un plan conserva los logs y limpia tanto `testingPlanId` como `capturePlanId`; deshacer el borrado los restaura.

### 6.4 Plan: definir la hipótesis una vez

Campos nuevos, todos opcionales para que los planes actuales sigan igual:

```ts
type PrimaryMetric =
  | { kind: 'win_rate'; targetRate?: number }   // objetivo global opcional contra los objetivos
  | { kind: 'first_prize_by_turn'; ownTurn: 2 | 3; order: 'first' | 'second' | 'both'; targetRate: number }

interface PlanTarget {
  archetypeId: string
  archetypeName: string
  targetMatches: number
  targetWinRate?: number
  /** Copia congelada de la presencia en el snapshot; ausente en objetivos manuales. */
  metaWeight?: { entries: number; classifiedEntries: number }
}
```

- **Objetivos:** manuales, o "Top N por presencia" desde un snapshot (propuesta inicial 10, editable: añadir, quitar, revisar). Se guarda de dónde salieron: snapshot, fuente Play u oficial, fecha, periodo, formato. Sin snapshot, selección manual; no se inventan pesos. Un arquetipo fuera del Top N puede ser objetivo manual, sin peso.
- **Congelación:** al guardarse la primera captura compatible y computable (aunque quede fuera de objetivos), o la primera partida manual del plan, quedan fijos el conjunto de arquetipos objetivo, la métrica principal con su umbral y filtro, y los `targetWinRate` (ver D4). Siguen editables la cantidad de práctica (`targetMatches`) y los textos, con el historial de cambios que ya existe. Para cambiar lo fijado se duplica el plan, sin copiar resultados; `duplicatePlan` hoy rechaza la misma versión (`src/db/testingPlanRepo.ts:240-242`) y pasa a admitirla. Una concesión 0–0 ignorada no congela nada. Con métrica `win_rate` sin `targetRate`, el encabezado muestra el valor observado sin diferencia: no se inventa un objetivo.
- **Planes existentes:** conservan partidas, criterios y veredictos. No se reclasifica nada. En la vista de importaciones de Live se distinguen de las entradas manuales y de las añadidas retroactivamente, y se indica "cobertura parcial desde <fecha del primer log importado>".

### 6.5 Modelo de datos

**Dexie v9**, solo índices, sin `upgrade()`:
- `matchLogs`: se añade el índice `logHash`.
- `series`: se añade el índice `live.capturePlanId` (o un campo plano equivalente; lo decide el plan de implementación).

**Campos nuevos (opcionales):**

| Fila | Campo | Contenido |
|---|---|---|
| `matchLogs` | `logHash` | Huella del texto normalizado |
| `matchLogs` | `live` | `parserVersion`, perspectiva (dueño, cómo se resolvió), orden, final, integridad del log, tomas por lado con turno y procedencia, primer ataque, primer KO, composición de mis premios, evidencia y candidatos del rival. Cada dato con `source` |
| `matchLogs` | `corrections` | Rastro de correcciones factuales |
| `series` | `live` | `source: 'ptcgl_log'`, `capturePlanId?`, `eligibility`, `capturedAt` |
| `testingPlans` | `primaryMetric`, `targets[].metaWeight`, `targetSource` | Sección 6.4 |

**Campos que dejan de ser obligatorios en una captura de Live** (hoy lo son en el tipo `MatchLog`): `setupQuality`, `brickLevel`, `firstOrSecond`, y `result` cuando la elegibilidad es `pending_result`. No se guarda ningún valor de relleno. El compilador señalará cada lectura que deba tratar la ausencia; las estadísticas de setup y de orden pasan a declarar cuántos juegos quedaron sin dato.

**Backup v7.** Las filas viajan completas, así que los campos nuevos ya sobreviven a exportar y restaurar. Se sube la versión por el codebook nuevo. Efecto: una compilación anterior rechazará un backup v7 (regla actual: versión mayor = rechazo). Los backups v1 a v6 se siguen leyendo.

**Sync.** Sin tablas nuevas. Las series y juegos nuevos se sincronizan como cualquier otro. Se añaden escenarios a `docs/sync-verification.md` (captura en A visible en B con su estado; corrección de rival en A cambia el alcance en B; mismo log pegado en A y en B sin conexión).

**Nombres de Live.** `localStorage`, ahora como lista. Siguen sin sincronizarse ni entrar en el backup.

### 6.6 Captura móvil

Entrada "Paste Live log" en el plan activo y en History; `/import-log` pasa a usar el mismo motor. QuickLog y la entrada manual no cambian.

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

- Cada dato del resumen es un chip editable. Solo se abre una pregunta cuando falta algo imprescindible, en este orden: "¿De quién es el log?", "¿Qué deck jugó tu rival?", el resultado. Todo lo demás (premios conocidos, problema de setup) es opcional y plegado. Con muchos conflictos se puede guardar y resolver después.
- Tras guardar, el resumen del plan se actualiza sin recargar y aparece un aviso con "Open log" y "Undo".
- **Sesión:** la captura desde un plan usa, o crea sin activarla, una sesión de tipo `testing` con la versión del plan, la fecha de hoy, BO1 y lugar "PTCG Live". No cambia la sesión activa ni usa el plan por defecto de la sesión. Sin plan, se usa la sesión activa si existe; si no, la versión del deck de la última importación viene preseleccionada en un chip editable, de modo que solo la primera importación de todas exige elegirla. Una ignorada 0–0 o un log de otra persona se guardan en ese mismo contexto de captura sin preguntar nada más; para el log de otra persona, deck y versión describen dónde se pegó, no quién jugó, y History no los muestra en esa fila.
- El tiempo de interacción (de pegar a guardar) y el de procesamiento se miden por separado en una prueba.

### 6.7 Analysis

Abarca la campaña, el perfil, la versión y el origen elegidos. Nunca mezcla registros de otra persona ni importaciones sin plan. Un selector de origen ("Live logs" / "All sources") decide si entran las entradas manuales y las añadidas retroactivamente; siempre se muestra cuántas hay de cada origen (ver D12). Las métricas de eventos solo existen para capturas de Live, sea cual sea el selector.

**A. Resumen.** Encabezado: hipótesis, métrica principal, valor observado, numerador y denominador, objetivo, diferencia en pp, cobertura. Si la métrica es de ritmo, ocupa ese sitio y el récord contra objetivos queda a la vista. No hay umbral global inventado promediando metas por matchup. Debajo:

```
Against targets        32–15   68.09%   primary
All computable         40–60   40.00%   context · 47 of 100 vs targets
Outside targets         8–45   15.09%   diagnosis
Opponent unconfirmed    0 games  No data  → review
Result pending          0                 → review
```

Invariante comprobada por prueba, por separado para W, L y T: total = dentro + fuera + por confirmar. Los pendientes de resultado y las ignoradas no entran en esa suma. Junto a las cifras: "These results describe the games you chose to import. Early endings you left out can change setup, tempo and win figures."

Por matchup: W-L-T, n, WR, Wilson 95%, objetivo y diferencia en pp. Progreso de práctica y evidencia siguen separados; el exceso cuenta para el análisis y no compensa cupos de otro rival.

Baseline: antes de la comparación se muestra un aviso cuando las dos versiones no son comparables en selección o cobertura (por ejemplo, una con todos sus juegos registrados y otra solo con los logs elegidos, o matchups cubiertos distintos).

**B. Ritmo.** Solo dentro de objetivos: primero y segundo, primer ataque verificable, primer KO, quién tomó el primer premio, turno del primer premio por lado, secuencia. Para la tasa "primer premio a T2 o T3":

| Caso | Clasificación |
|---|---|
| Premio observado a más tardar al cierre de T | Éxito |
| Juego observado desde el inicio hasta cerrar T, sin premio a tiempo | Fallo observado |
| Final legítimo antes de cerrar T, sin premio | Final temprano (excluido) |
| Faltan eventos, perspectiva u orden | Información insuficiente (excluido) |

Tasa = éxitos / (éxitos + fallos). Las dos exclusiones se muestran aparte con su n. Denominador cero = sin datos. La tasa no altera el récord y no se anuncia como probabilidad sobre todas las partidas.

**C. Meta.** Con pesos válidos: `Σ(peso × WR) / Σ(peso)` sobre los matchups con datos, junto al observado, con el peso cubierto, los matchups sin datos y la marca "partial" si falta alguno. Sin pesos o sin peso cubierto no se calcula. Si el snapshot permite saberlo, se muestra aparte qué parte del meta completo suman los objetivos. No se imputa nada a rivales desconocidos ni se usan cuotas de práctica como pesos (ver D6).

**Acceso a los registros.** Cada cifra enlaza a History filtrado por URL (`plan`, `scope`, `archetype`, `status`).

### 6.8 Pausa de AI Review

Una constante `AI_REVIEW_PAUSED = true`: oculta "Review with AI" en juegos sin revisión y la sección de Settings para revisiones nuevas. Las revisiones existentes se siguen abriendo y leyendo; backups, parser v2, anonimización, tabla y funciones del servidor no se tocan. El servicio sigue apagado.

---

## 7. Decisiones estadísticas

| Tema | Decisión |
|---|---|
| Unidad | Récord por serie (BO1 de Live = una serie de un juego). Eventos y ritmo por juego. Cada cifra dice su unidad |
| WR | `W / (W + L + T)`, convención vigente |
| Intervalo | Wilson 95% sobre W de n, descriptivo. No corrige la selección manual ni la dependencia entre partidas |
| n = 0 | "No data". Nunca 0% ni 50% |
| Muestra pequeña | n < 10 marcado, también con 100% |
| Ponderado | Sin intervalo. Parcial si falta algún objetivo |
| Diferencias | En puntos porcentuales, observado menos objetivo |
| Ritmo | Cuatro categorías; tasa solo sobre evaluables |
| Datos faltantes | Invalidan solo la métrica que dependen de ellos; cada métrica muestra cuántos juegos dejó fuera y por qué |
| Agregación | Sumar conteos y después calcular. Nunca promediar porcentajes |

---

## 8. Plan por etapas

Cada etapa deja la app usable y termina con `yarn test`, `yarn build` y `yarn lint` comparado con la línea base de 18 errores.

| Etapa | Contenido | Se comprueba con |
|---|---|---|
| TL0 | Rama `feature/testing-lab-v2`. Pausa de AI Review. Los dos logs del anexo como fixtures literales | Pruebas existentes en verde; History sin botón de revisión nueva |
| TL1 | `src/live/`: normalización, separación, perspectiva, cronología, hechos, premios, elegibilidad, huella | Tabla de la sección 8 de la spec para A y B; fixtures derivados (derrota, empate, truncado, victoria sin premios, moneda del rival, premio oculto, seis revelados, copias repetidas, efecto que cambia premios, KO entre turnos, dueño dudoso en daño) |
| TL2 | Identificación del rival, `classifyScope`, Dexie v9, capturas en `seriesRepo`, compuerta `excluded`, correcciones, congelación, backup v7, restore | Caso de 100 partidas y sus variantes; ganadores invertidos; desconocido, duplicado, pendiente; borrar y deshacer; restore de v6 y v7 |
| TL3 | Captura móvil, entradas en plan y History, sesión automática, `/import-log` sobre el motor nuevo | Pruebas de render; recorrido en 390 px y escritorio |
| TL4 | Formulario del plan: métrica principal, Top N con pesos, bloqueo ampliado, duplicar | Pruebas del repositorio y del formulario; plan manual fuera del Top 10 |
| TL5 | Analysis: partición, objetivo frente a observado, ponderado, ritmo, premios, enlaces a History | 9-1 y 1-9 con pesos 20/80 = 26%; cinco juegos yendo segundo = 2/3; invariantes |
| TL6 | Regresión completa, Chrome con datos aislados, `PLAN.md`, `DATA_MODEL.md`, `docs/sync-verification.md`, codebook, v1.11.0 | Entrega con lo realmente ejecutado y lo que quedó sin comprobar |

---

## 9. Riesgos y limitaciones

| Riesgo | Tratamiento |
|---|---|
| Solo hay redacción real de un tipo de final: concesión del rival. No hay ejemplo real de derrota, de concesión propia, de victoria por seis premios, de mulligan, de deck-out ni de tiempo | Esas líneas se tratan como no verificadas: sin línea reconocida, el final es `unknown`, nunca derrota. Hacen falta logs reales (D8) |
| Catálogo de arquetipos desactualizado o sin sincronizar | Se propone el nombre observado sin ID; la partida queda "por confirmar". Conviene sincronizar el meta antes de empezar una campaña |
| Atribución de dueño incorrecta en líneas de daño de Live | Evento guardado como dudoso; no alimenta la identificación |
| Sync real nunca verificada (v4 a v8 pendientes) y ahora v9 | El desarrollo se hace con datos aislados. Usar la compilación nueva en un dispositivo con sesión en la base de producción equivale a llevar el esquema a producción: no se hace hasta pasar la verificación |
| Backup v7 ilegible para compilaciones anteriores | Aceptado; se documenta |
| Hechos guardados con un parser que luego mejora | `parserVersion` por juego. Reanalizar es una acción explícita que muestra qué cambiaría, nunca automática |
| Sin remoto de git | 250 commits solo en este disco. Fuera del alcance, pero sigue siendo el mayor riesgo del proyecto |

---

## 10. Queda a criterio de quien implemente

Nombres exactos de campos y funciones más allá de los contratos de la sección 6, forma interna de los eventos, componentes, textos, umbrales internos de puntuación del identificador (siempre que cumplan los resultados esperados de A y B y los casos de empate), y la forma de tipar el resultado pendiente.

---

## 10b. Decisiones tomadas por quien diseña (revisables)

Salieron de la revisión independiente del diseño. No cambian lo que pediste; fijan cómo se cumple.

1. El alcance se deriva siempre al leer; `testingPlanId` se mantiene y se repara, pero ninguna cifra depende de él (5.3).
2. Los ids de una captura salen de la huella del log, para que un doble guardado o dos dispositivos converjan (6.1).
3. Un BO3 nunca se infiere; se declara con un interruptor (6.1).
4. Un juego suelto en un plan solo BO3 es contexto incompatible (6.1).
5. La métrica de WR admite un objetivo global opcional; sin él no se muestra diferencia (6.4).
6. Se puede duplicar un plan sobre la misma versión (6.4).
7. Sin plan ni sesión, la versión de la última importación viene preseleccionada (6.6).
8. "Pendiente de verificación" se resuelve confirmando a mano o sustituyendo el log por el completo (6.3).
9. Rival y resultado de una serie de Live quedan auditados por cualquier ruta que los cambie, incluida Merge Opponents (6.3).

---

## 11. Decisiones que necesitan a Mario

Cada una lleva mi propuesta. Lo que no se corrija se implementa como está propuesto.

| # | Asunto | Por qué importa | Propuesta |
|---|---|---|---|
| D1 | **La regla 0–0 dentro de un BO3.** La spec habla de "partida" y el ejemplo es BO1 | En un BO3, una concesión 0–0 decide el match. Ignorarla dejaría un 1–0 sin decidir | La regla se aplica a capturas BO1. En un BO3 el juego cuenta para el resultado del match y queda fuera solo de las métricas de eventos |
| D2 | **Importaciones antiguas.** Ya hay juegos guardados con su log | Aplicarles la regla 0–0 ahora cambia cifras pasadas | No se tocan. Más adelante, una acción explícita "Re-analyze imported logs" que muestre qué cambiaría antes de aplicar |
| D3 | **Logs de otra persona.** El anexo B es de otro jugador y otro deck | La spec pide "archivar aparte". Guardarlos obliga a colgarlos de una sesión y un deck míos, que no son los de quien jugó | Se guardan en History marcados "Other player's log", fuera de toda estadística, sin vista de análisis propia. Mis nombres de Live pasan a ser una lista. Alternativa más simple si no los necesitas: rechazarlos sin guardar |
| D4 | **Qué se congela.** La spec nombra conjunto, umbral y filtro | Los `targetWinRate` por matchup también son umbrales, y los planes actuales con partidas quedarían congelados desde hoy | Se congelan también los `targetWinRate`. Los planes existentes con partidas quedan congelados; para cambiarlos, duplicar |
| D5 | **Cobertura del ponderado.** La spec usa cualquier matchup con datos; el baseline actual exige n ≥ 3 | Con n = 1 un matchup aporta todo su peso con 0% o 100% | Cubierto con n ≥ 1, como pide la spec, mostrando el n mínimo y la marca de muestra pequeña |
| D6 | **Pesos del baseline.** "Mismos pesos" frente a "no uses cuotas de práctica como pesos" | Hoy la comparación ajustada usa justamente las cuotas de práctica | Con pesos de meta en el plan, la comparación ajustada usa esos pesos para las dos versiones. Sin ellos, se mantiene la actual, rotulada como "mezcla de práctica" |
| D7 | **Cierre del turno.** Un premio tomado en el Pokémon Checkup que sigue a mi T2 | Decide éxito o fallo en el umbral | Cuenta como "a más tardar al cierre de T2": es consecuencia del tablero de ese turno. Queda etiquetado `between_turns` |
| D8 | **Logs reales que faltan** | Sin ellos, esos finales se quedan en "desconocido" | Pásame, cuando los tengas, un log de: derrota, concesión tuya, victoria por seis premios y uno con mulligan |
| D9 | **"Consistencia".** El encargo la lista; la spec no la define | No quiero inventar una métrica | Primera versión: tasa de primer ataque a T2 propio y tasa de la marca manual "setup problem". Lo demás, cuando lo definas |
| D10 | **Hipótesis cuantificables.** El encargo dice "basadas en eventos"; la spec limita a WR o primer premio a T2/T3 | Alcance de la primera versión | Las dos de la spec. El evaluador queda preparado para añadir otras (primer ataque, evolución) sin rediseño |
| D12 | **Qué entra en la partición del plan.** La spec separa las entradas manuales de la vista de Live, pero un plan puede tener ambas | Cambia los denominadores del indicador principal | Por defecto "Live logs" cuando el plan tiene alguna captura, con una línea "N manual entries not shown · Show all". El progreso de práctica sigue contando todas |
| D11 | **Git.** Hay 7 documentos de M6 sin commitear | La rama nueva los arrastraría | Commitearlos en la rama actual y abrir `feature/testing-lab-v2` desde ahí |
