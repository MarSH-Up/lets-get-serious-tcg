# Let's Get Serious: estado actual

Fecha de este resumen: 2026-12-22. Último commit: 2026-12-08 00:48 (`358243d`), hace dos semanas.

> **Nota posterior, mismo día.** Este resumen es una foto tomada antes de dos cambios:
> - **Prioridades.** AI Review (M6) y M7 quedan en pausa. El trabajo activo es Testing Lab v2 (importación de logs de Live e hipótesis con evidencia). El borrador del diseño está en `docs/superpowers/specs/2026-12-22-testing-lab-v2-design.md`, pendiente de aprobación. La sección "Dónde continuar" de abajo ya no refleja el orden acordado.
> - **Git.** Se configuró el remoto `origin` (GitHub) y los documentos pendientes se commitearon. Lo que se dice abajo sobre "sin remoto" y "7 archivos sin commitear" describe el estado anterior.

## En una frase

La app está en **v1.10.0** con los milestones M1 a M6 implementados en código (M5b, M7 y M8 sin empezar). Lo último que se hizo fue efectivamente **AI review (M6)**, que quedó completo pero **apagado**: falta la comprobación en Chrome y una lista de pasos que solo tú puedes hacer (cuentas, claves, despliegue).

## Salud del código (comprobado hoy)

| Comprobación | Resultado |
|---|---|
| `yarn test` | Pasa: 2604 tests en 150 archivos |
| `yarn build` | Pasa. Un solo chunk JS de 1,59 MB (456 KB gzip); Vite avisa del tamaño |
| Clave de OpenAI en el bundle | Limpio: ninguna referencia a OpenAI en `dist/` |
| `yarn lint` | **Falla: 18 errores y 1 warning** |

Los errores de lint están en `src/pages/Stats.tsx` (13, componentes creados durante el render), `src/components/ui/badge.tsx`, `button.tsx`, `toggle.tsx`, `src/pages/DeckVersions.tsx` e `src/pages/ImportLog.tsx`. Ninguno está en el código de AI review (`src/ai`, `server`, `shared`, `api`). No comprobé en qué commit entraron.

## Estado de git

- Rama actual: `feature/m3-meta-intelligence`. A pesar del nombre, **contiene M1 a M6**: las ramas `feature/m1-data-integrity` y `feature/m2-testing-lab` ya están fusionadas en ella.
- `main` sigue en el baseline v1.4.0 (`68083b3`). La rama va **250 commits por delante**.
- **No hay ningún remoto configurado** (`git remote -v` está vacío). Todo el trabajo desde el 29 de noviembre existe solo en este disco.
- **7 archivos de documentación modificados sin commitear** (44 líneas añadidas, 31 quitadas): `.env.example`, `AI_REVIEW.md`, `CARD_KNOWLEDGE.md`, `ENVIRONMENT.md`, `PLAN.md`, el plan de M6 y `docs/sync-verification.md`. Son correcciones de docs de la última ronda de fixes. Revisé tres de ellas contra el código y coinciden (401/403 como token inválido, `AI_DEV_MOCK=true`, el texto del límite de gasto).
- No comprobé qué versión está desplegada en Vercel.

## Milestones

Fuente: `PLAN.md` y la spec de arquitectura (`docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md`). Orden de prioridad acordado: M1, M2, M3, M4, M5a, M6, **M7, M5b, M8**.

| Milestone | Qué es | Versión | Estado |
|---|---|---|---|
| M1 | Integridad de datos: entidad `series`, ids de deck y versión en los logs, reconciliación | v1.5.0 | Hecho |
| M2 | Testing Lab: planes de testing, progreso, análisis contra baseline, backup v3 | v1.6.0 | Hecho, falta Chrome y sync |
| M3 | Meta: caché de Limitless Play, cola de sync, mapeo de arquetipos, periodos, import oficial, backup v4 | v1.7.0 | Hecho, falta Chrome y confirmaciones en navegador |
| M4 | Testing conectado: matriz de matchups, tendencias, benchmark "You vs the field", snapshots, planes desde el meta, backup v5 | v1.8.0 | Hecho, falta Chrome y sync |
| M5a | Conocimiento de cartas: builder de TCGdex, formato del artefacto, sección "Card data" | v1.9.0 | Hecho, **falta construir el artefacto real** |
| M6 | AI review de una partida | v1.10.0 | Hecho, **apagado en producción** |
| M7 | Strategic review | | Sin diseñar |
| M5b | Deck intelligence | | Sin diseñar |
| M8 | Player intelligence (objetivos de habilidad) | | Sin diseñar |

Base de datos personal en schema v8; formato de backup v6.

Las casillas de los planes en `docs/superpowers/plans/` nunca se marcaron (0 marcadas en los seis planes), así que no sirven para ver el avance. La referencia es `PLAN.md`.

## Hipótesis: cómo funcionan hoy

La hipótesis es el eje del roadmap. La spec define el ciclo así:

```
Análisis del meta → Hipótesis → Versión del deck → Plan de testing → Testing → Análisis → Decisión
```

Todo el ciclo existe en código. Lo que **no** existe es que la app juzgue la hipótesis por ti: el veredicto siempre lo pones tú.

### Hay dos hipótesis distintas

| | Hipótesis de la versión | Hipótesis del plan |
|---|---|---|
| Dónde vive | `DeckVersion.hypothesis` | `TestingPlan.hypothesis` |
| Desde cuándo | v1.4.0 (antes del roadmap) | M2, v1.6.0 |
| Obligatoria | No | Sí, el plan no se guarda sin ella |
| Qué responde | Tu juicio global sobre la lista | Si se cumplió lo que buscaba esa campaña de testing |
| Veredicto | `hypothesisVerdict` | `verdict`, con notas y conclusiones |
| Dónde se pone | Decks, en cada versión | Testing Lab, al final del análisis del plan |

Los dos veredictos usan los mismos tres valores, que en pantalla se leen **Held up**, **Rejected** y **Not enough data** (guardados como `confirmed`, `rejected`, `inconclusive`). Son independientes: pueden no coincidir y ninguno escribe al otro. En Decks, debajo del veredicto de cada versión, aparece la lista de sus planes con el veredicto de cada uno.

### El plan de testing

Un plan es una hipótesis sobre **una** versión de un deck, más cuántas partidas quieres jugar contra cada arquetipo.

- **Tres formas de crearlo:** a mano, importando una plantilla JSON, o desde un snapshot del meta (M4). El constructor desde el meta solo propone los objetivos por arquetipo; la hipótesis la escribes tú.
- **Versión base opcional** para comparar (mismo deck, otra versión).
- **Las partidas entran al plan de forma explícita:** por defecto de la sesión, eligiéndolo al registrar, o añadiendo después una partida ya jugada, que queda marcada como "added retroactively". Nunca se asigna nada automáticamente.
- **Identidad bloqueada:** con la primera partida, el deck y la versión del plan ya no se pueden cambiar. Para probar otra versión se duplica el plan (misma hipótesis, formato y objetivos, sin partidas).
- **Los cambios quedan registrados:** editar la hipótesis, los objetivos o el formato añade una entrada al historial del plan ("Hypothesis was: ...").
- **Borrar o archivar un plan nunca borra partidas**, y el borrado tiene Undo.

### Qué ves para decidir

El análisis del plan muestra, sin calcular ningún veredicto:

- Récord y win rate por arquetipo objetivo, con intervalo de Wilson al 95%.
- **Completion** (partidas jugadas sobre las planeadas) y **Evidence** (cuántos matchups tienen menos de 10 partidas), por separado. La pantalla lo dice: "Completion is not evidence. The verdict is always yours."
- Partidas fuera de plan, yendo primero o segundo, calidad de setup y causas de derrota.
- **Comparación con la versión base:** por matchup, sobre los objetivos del plan, y una comparación ajustada con los mismos pesos para las dos versiones. Esta última solo aparece si hay al menos 3 partidas por lado en matchups que sumen el 50% del peso, no lleva intervalo y está etiquetada como descriptiva, no causal.

Los experimentos A/B controlados están fuera del roadmap a propósito (non-goal de la spec).

### Por dónde viaja una hipótesis

- **Backup y export:** hipótesis y veredicto van en el bundle, con su explicación en el codebook.
- **Plantilla JSON de plan:** lleva la hipótesis, el formato y los objetivos, sin resultados ni ids.
- **AI review:** el revisor puede leerla como contexto con dos herramientas. `get_plan_progress` envía la hipótesis del plan (hasta 500 caracteres) y su veredicto; `list_deck_versions` envía la de cada versión (hasta 300) y su veredicto. Se les quitan los nombres de jugador que el dispositivo conoce; el resto va tal como lo escribiste, y el texto de consentimiento lo avisa. Las notas del veredicto y las conclusiones no se envían.

### Huecos que encontré

1. **El win rate objetivo no se usa.** Cada objetivo admite un `targetWinRate` (por ejemplo 50% contra Gholdengo). Se puede escribir en el formulario, se valida, se exporta y se importa, pero ninguna pantalla lo compara con el resultado real, y tampoco llega al revisor de IA. Es el dato que más directamente diría si la hipótesis se cumplió.
2. **Las notas del veredicto de versión no tienen pantalla.** `DeckVersion.hypothesisNotes` existe en el tipo y en los datos de ejemplo, pero no hay dónde verlo ni editarlo. El plan sí tiene sus notas y conclusiones.
3. **La IA no evalúa hipótesis.** M6 revisa una partida suelta. Juzgar una hipótesis a lo largo de un plan sería trabajo de M7, que no está diseñado.
4. **`skillObjectives` está vacío** en todos los planes; se reserva para M8.
5. **`DATA_MODEL.md` no lista** `hypothesisVerdict` ni `hypothesisNotes` en la tabla de versiones (el veredicto solo se menciona en la sección del plan).
6. **Sin verificar en real:** la comprobación en Chrome del Testing Lab (M2) y el escenario de sync S9 (un plan borrado en un dispositivo mientras otro le asigna una partida).

### Para probarlo

"Load sample data" en Settings crea el ciclo completo: la versión v1.0.0 con la hipótesis "One Boss is enough with Kirlia draw to find it" ya marcada como rechazada, la v1.1.0 con una hipótesis nueva sin veredicto, y un plan activo sobre la v1.1.0 con la v1.0.0 como base.

## Qué se construyó en AI review (M6)

Lo que puedes hacer ahora, con el mock de desarrollo: abrir una partida con log importado en History, pulsar **Review with AI**, aceptar el consentimiento y obtener una revisión con hallazgos, evidencia y los datos que consultó el revisor. Puedes dar tu opinión por hallazgo (agree, disagree, unsure).

Piezas:

- **Parser v2** del log de PTCG Live, que anonimiza en el dispositivo: tú eres `Player`, el rival `Opponent`. Si no puede proteger los nombres, no envía nada.
- **Dos funciones en Vercel** (`/api/ai/review`, `/api/ai/status`), sin almacenamiento propio. La clave de OpenAI vive solo en el servidor.
- **8 herramientas de solo lectura** que el modelo puede pedir (tus partidas, progreso de plan, versiones y listas de deck, cuotas y matchups del meta, resultados de un arquetipo, texto de carta), con topes por revisión.
- **Tabla `aiReviews`**: se sincroniza, va en el backup, se borra junto con su partida (con Undo) y se marca como desactualizada si cambia la partida.
- **Consentimiento por dispositivo**, que no se sincroniza.
- **Mock de desarrollo** (`AI_DEV_MOCK=true yarn dev`) y dos partidas de ejemplo en `evals/fixtures/`.

Después de los commits de la funcionalidad hubo unas 40 correcciones de revisión (7 y 8 de diciembre), casi todas sobre anonimización, textos de la pantalla y restauración de backups.

Dos interruptores en el código siguen en su valor seguro:

- `DATABASE_CLAIM_VERIFIED = false` en `server/ai/auth.ts`: el servidor rechaza toda revisión real hasta que confirmes que un token de otra base de datos de Dexie Cloud es rechazado.
- `FORMAT_WITH_TOOLS = true` en `server/ai/openaiProvider.ts`: sin probar contra OpenAI real.

## Lo que falta para cerrar M6

### Puedo hacerlo yo contigo, sin cuentas

1. **Commitear los 7 archivos de docs** pendientes.
2. **Comprobación en Chrome con el mock** (paso 7 de la Tarea 13 del plan de M6), primero a 390 px y luego escritorio: consentimiento, progreso, hallazgos, feedback que persiste, banner de desactualizado, borrar y deshacer, exportar y restaurar, y que el cuerpo de la petición no lleve `player-01` ni notas.

### Solo tú (checklist de `AI_REVIEW.md`, 10 pasos, ninguno hecho)

1. Crear la base de datos de **desarrollo** de Dexie Cloud y pasar los escenarios de sync S-AI1 a S-AI4. Después, backup completo de producción antes de que tus dispositivos carguen el schema v8.
2. Proyecto dedicado en OpenAI con **límite de gasto forzado** (una alerta no corta nada).
3. Variables en Vercel, con `AI_REVIEW_ENABLED=false`.
4. Desplegar y ver que `/api/ai/status` responde JSON.
5. Leer el `sub` real de tu token.
6. Poner ese `sub` en `LGS_AI_ALLOWED_USERS`.
7. **Bloqueante:** comprobar que un token de otra base de datos es rechazado. Si pasa, se cambia `DATABASE_CLAIM_VERIFIED` a `true` en un commit.
8. Antes del paso siguiente, construir y desplegar el artefacto de cartas. Luego comprobar que el límite de gasto se aplica de verdad.
9. Una revisión real desde el móvil.
10. Comprobaciones negativas (sin sesión, cuenta no permitida, función apagada).

## Deuda acumulada de milestones anteriores

Todo esto está escrito en los docs como pendiente y nada se ha ejecutado:

- **Sync real con Dexie Cloud:** la tabla de resultados de `docs/sync-verification.md` está vacía para todo: S1 a S10 (M1), M4-S1 a M4-S9 y S-AI1 a S-AI4. La regla del propio documento es no llevar ningún schema nuevo a la base de datos de producción hasta que pasen en desarrollo y exista un backup. Hoy eso cubre los schemas v4 a v8.
- **Artefacto de cartas (M5a):** `public/cards/` no existe. Hay que decidir **antes del primer commit** si el archivo puede ser público (queda en el historial de git para siempre), luego `yarn cards:probe`, build de prueba y `yarn cards:build` (unos 25 minutos). Sin el artefacto, AI review funciona pero juzga una partida recortada.
- **Chrome (móvil y escritorio)** de M2, M3, M4 y M5a.
- **Limitless (M3)**, confirmaciones en navegador en `LIMITLESS_INTEGRATION.md`: cabeceras de rate limit no legibles, Web Locks en iOS Safari, Android Chrome y PWA instalada, acceso a Limitless Labs, y fechas de rotación oficiales (los periodos sembrados siguen sin verificar).

## Decisiones tuyas abiertas

- ¿Es aceptable el mínimo de **4 caracteres por palabra** en los nombres de jugador para AI review? Hoy un nombre con una palabra más corta no se puede revisar.
- ¿El artefacto de cartas puede ser **público**?
- ¿Quieres que el análisis del plan compare el **win rate objetivo** con el resultado real? Hoy el dato se guarda pero no se muestra (ver "Hipótesis", hueco 1).
- Excepción heredada: `src/services/pokewallet.ts` todavía lee `VITE_POKEWALLET_API_KEY` como respaldo. Un valor ahí acabaría en el bundle; `ENVIRONMENT.md` pide no definirla y quitar ese respaldo sigue pendiente.

## Dónde continuar

Mi recomendación, en este orden:

1. **Asegurar el trabajo.** Commitear los docs y añadir un remoto. 250 commits sin copia fuera de este disco es el mayor riesgo ahora mismo.
2. **Chrome con el mock de AI review.** No necesita cuentas y cierra la parte de M6 que depende del código. Si aparece algo, se arregla con el contexto todavía fresco.
3. **Base de datos de desarrollo de Dexie Cloud.** Una sola sesión desbloquea los tres bloques de sync pendientes (M1, M4, M6) y, con ellos, el paso a producción.
4. **Artefacto de cartas.** Decisión de público o no, build y commit.
5. **Checklist de OpenAI y Vercel**, hasta la primera revisión real.
6. **Fusionar a `main`** por PR.
7. Solo entonces, **diseñar M7** (Strategic review), que en la spec está definido solo a nivel de contrato.

La alternativa es empezar M7 ya y dejar las verificaciones para después. No la recomiendo: M7 se apoya en M6, y M6 todavía no ha hecho ni una revisión real.

## Documentos de referencia

| Documento | Para qué |
|---|---|
| `PLAN.md` | Estado por milestone |
| `docs/superpowers/specs/2026-11-29-lgs-competitive-lab-architecture-design.md` | Arquitectura y contratos compartidos M1 a M8 |
| `docs/superpowers/plans/` | Plan de implementación de cada milestone |
| `AI_REVIEW.md` | Todo sobre AI review, incluida tu checklist y la resolución de problemas |
| `CARD_KNOWLEDGE.md` | Builder de cartas y su checklist |
| `docs/sync-verification.md` | Escenarios de sync con dos dispositivos |
| `LIMITLESS_INTEGRATION.md` | Integración con Limitless y confirmaciones pendientes |
| `DATA_MODEL.md` | Modelo de datos y definiciones estadísticas |
| `ENVIRONMENT.md` | Variables de entorno |
