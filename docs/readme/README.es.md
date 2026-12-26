<p align="center">
  <img src="https://github.com/user-attachments/assets/b1c38cab-9afc-4bd9-ab0e-147261016622" alt="SaveSlot — El historial crece hacia afuera y los cambios siguen siendo auditables. Dos líneas de tiempo ancladas a la evidencia. Cada hecho rastreado hasta su origen." width="100%">
</p>

# SaveSlot

[English](../../README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · **Español** · [Deutsch](README.de.md) · [Français](README.fr.md)

[![ci](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml/badge.svg)](https://github.com/fluxvita/saveslot/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](../../LICENSE)
[![node](https://img.shields.io/node/v/@fluxvita/saveslot)](https://www.npmjs.com/package/@fluxvita/saveslot)
[![SaveSlot hosted MCP connector on Glama](https://glama.ai/mcp/connectors/ai.saveslot/saveslot/badges/score.svg)](https://glama.ai/mcp/connectors/ai.saveslot/saveslot)
[![SaveSlot MCP server on Glama](https://glama.ai/mcp/servers/FluxVita/saveslot/badges/score.svg)](https://glama.ai/mcp/servers/FluxVita/saveslot)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-fluxvita-saveslot-3bbd89fd/badge.svg)](https://www.tensorblock.co/mcp/servers/github-fluxvita-saveslot-3bbd89fd)

<p>
  <a href="https://app.saveslot.ai"><img src="https://img.shields.io/badge/SaveSlot_Cloud-Try_Hosted-111111?style=for-the-badge" alt="Probar SaveSlot Cloud"></a>
  <a href="https://cursor.com/en/install-mcp?name=saveslot&config=eyJ1cmwiOiJodHRwczovL2FwaS5zYXZlc2xvdC5haS9tY3AifQ=="><img src="https://cursor.com/deeplink/mcp-install-dark.svg" alt="Añadir el servidor MCP de saveslot a Cursor" height="28"></a>
  <a href="https://insiders.vscode.dev/redirect/mcp/install?name=saveslot&config=%7B%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fapi.saveslot.ai%2Fmcp%22%7D"><img src="https://img.shields.io/badge/VS_Code-Install_MCP-0098FF?style=for-the-badge&logo=visualstudiocode&logoColor=white" alt="Instalar el servidor MCP de saveslot en VS Code"></a>
</p>

**La base de datos de código abierto que comparten tus agentes de IA — con historial y deshacer al estilo Git**

Usa ChatGPT, Claude y tus herramientas de IA favoritas para gestionar clientes, seguir pedidos, registrar gastos y más. Simplemente conversando.

![Un agente detecta un pedido duplicado ya guardado en SaveSlot; un segundo agente consulta el mismo pedido entre tablas y calcula el inventario restante](../assets/readme-dual-agent-demo.png)

*Izquierda: al pedirle registrar de nuevo el pedido de Mia Wang, el Agente A consulta `shop_order_book.orders`, detecta la fila existente y pide confirmación antes de duplicarlo. Derecha: el Agente B (Codex) lee la misma base de datos de SaveSlot y cruza el pedido con el inventario para calcular el stock restante (`30 − 3 = 27` bolsas).*

## Por qué SaveSlot

- **SQL exacto, no suposiciones difusas.** Los agentes traducen lo que dices a escrituras estructuradas; SaveSlot valida, almacena y consulta de forma determinista con SQL, sin llamar a ningún modelo en la ruta crítica.
- **Compartido entre todos tus agentes.** Una base de datos local-first (PGlite embebido en local, PostgreSQL en modo servidor) compartida por Claude Code, Codex, Cursor, Claude Desktop, VS Code y tus scripts.
- **Historial completo, evidencia y conflictos explícitos.** Todo el estado deriva de un único log append-only. Cada valor conserva su línea de tiempo y cita original; las actualizaciones en conflicto se pausan para confirmación en lugar de reemplazar silenciosamente valores previos, y el borrado de privacidad incluye vista previa, periodo de gracia y purga física.

![3 Agents. 1 Shared Fact. — SaveSlot registra las escrituras aceptadas en un log append-only con evidencia original, pausa las actualizaciones en conflicto en un control pendiente y expone tablas auditadas](https://github.com/user-attachments/assets/6e02323b-d365-4e43-8bc0-29537e1dd0fe)

*SaveSlot guarda cada escritura aceptada en un log append-only junto con su evidencia original, pausa las actualizaciones conflictivas en un control de confirmación y refleja en las tablas vigentes solo el estado auditado.*

### Historial bitemporal

![Normal DB vs. Bitemporal — SaveSlot añade las correcciones retroactivas como una capa nueva conservando el historial previo, de modo que consultar una fecha pasada devuelve tanto el valor corregido como lo conocido en ese momento](https://github.com/user-attachments/assets/2bf9364e-c547-4dba-9683-8e57ff6f19f4)

*Una corrección retroactiva añade una nueva capa sin eliminar el estado anterior: consultar el 3 de abril devuelve tanto la verdad corregida (`$500`) como lo que el sistema sabía el 3 de abril (`$350`).*

## Inicio rápido

### Opción 1 · CLI local-first (PGlite embebido)

> **Requisitos:** macOS o Linux (glibc; musl/Alpine aún no es compatible) con Node `>=24.22.1 <25` o `>=26.12.1`. Para modo servidor, otros hosts, scripts sin terminal o instalación desde el código fuente, consulta [`docs/guide/11-deployment.md`](../guide/11-deployment.md) y [`docs/spec/06-cli.md`](../spec/06-cli.md) §3 (que también cubre `EACCES` con `npm install -g` en Linux).

```sh
npm install -g @fluxvita/saveslot
saveslot setup      # elige la plantilla running; conecta agentes locales como Claude Code y Codex
```

Luego dile a tu agente:

> Hoy corrí 5 km en 28 minutos, se sintió ligero.

Si el agente pide permiso para usar las herramientas de SaveSlot, acéptalo. La carrera queda guardada como una fila estructurada con tus palabras exactas como evidencia: pregúntale a cualquier otro agente conectado o ejecuta `saveslot record read health.runs`. Para ver las palabras de las que salió una fila, ejecuta `saveslot history show health.runs <ID de fila> --sources`.

### Opción 2 · SaveSlot Cloud (modo servidor alojado)

Inicia sesión en [app.saveslot.ai](https://app.saveslot.ai) y conecta tu agente al endpoint MCP remoto mediante OAuth:

```text
https://api.saveslot.ai/mcp
```

Con la CLI instalada, ejecuta `saveslot setup --profile cloud` (Claude Code y Codex) o `saveslot connect <host> --profile cloud` (Cursor, Claude Desktop y VS Code). Para hosts que solo se conectan a un despliegue alojado (como ChatGPT o Claude en la web), consulta [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

### Elige tu despliegue

| | SaveSlot Cloud | Modo local | Servidor autoalojado |
|---|---|---|---|
| **Almacenamiento** | PostgreSQL alojado | PGlite embebido en tu máquina (socket Unix) | Tu propio servidor + PostgreSQL |
| **Conexión de agentes** | MCP remoto (OAuth) y HTTP | MCP local (`saveslot mcp` por stdio) y HTTP local | MCP remoto (OAuth o token) y HTTP por HTTPS |
| **Documentación** | [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/) | [`docs/guide/11-deployment.md`](../guide/11-deployment.md) | [`docs/guide/13-self-hosting.md`](../guide/13-self-hosting.md) |

## Agent Skills oficiales listos para usar

SaveSlot incluye [Agent Skills](../../packages/skills/README.md) de código abierto (`@fluxvita/saveslot-skills`) con esquemas y flujos listos para usar:

[![Vista previa de los Agent Skills oficiales en saveslot.ai — Bills & Subscriptions, Health Log, Shop Order Book, Creator Hub, Project Keeper y Founder Relationship CRM](https://github.com/user-attachments/assets/688ac939-a069-41dd-bf2c-4088a57c304a)](https://saveslot.ai/skills/)

| Área | Skills oficiales |
|---|---|
| **Personal y hogar** | `bills-subscriptions` · `job-search` · `school-family` · `fitness-log` · `baby-care` |
| **Negocios independientes y creadores** | `shop-orders` · `handmade-shop` · `resale-profit` · `solo-business-crm` · `creator-partnerships` · `content-studio` |
| **Trabajo e investigación** | `project-keeper` · `founder-relationship-crm` · `hiring-tracker` · `competitor-tracker` · `industry-tracker` · `research-hub` |

Explora escenarios en [saveslot.ai](https://saveslot.ai) o consulta [`packages/skills/README.md`](../../packages/skills/README.md).

## Cómo funciona

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/readme-architecture-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="../assets/readme-architecture-light.svg">
  <img alt="saveslot architecture overview: AI agents, connectors, and CLI connect to the deterministic saveslot kernel (write gatekeeper, append-only log, restricted SQL and derived engine), backed by PGlite or PostgreSQL, live Artifacts, and portable log export" src="../assets/readme-architecture-light.svg" width="100%">
</picture>

- **Un único registro de solo adición como fuente de verdad.** Cada escritura guarda su cita original, su línea de tiempo de negocio y el actor; las tablas, el historial y los resúmenes derivados se reconstruyen de forma determinista a partir de ese registro.
- **Concurrencia multiagente segura por defecto.** Los cambios sin solapamiento se combinan automáticamente; las escrituras en conflicto o de alto impacto se detienen en una cola persistente con puertas de confirmación explícitas en lugar de sobrescribir hechos previos en silencio.
- **SQL determinista, cero llamadas a modelos en el núcleo.** Un compilador SQL con lista blanca valida tipos y unidades físicas, actualiza tablas derivadas en la misma transacción, evoluciona esquemas con tablas versionadas y alimenta vistas vivas de solo lectura (Artifacts).
- **Borrado de privacidad verificable, mismo motor en local o en servidor.** Las cabeceras inmutables preservan la cadena de auditoría mientras los bloques de contenido sensible pueden purgarse físicamente y reproducirse; funciona embebido en PGlite en local o sobre PostgreSQL en modo servidor.

Para ver las capas completas, los invariantes del núcleo (K1–K14) y el diseño de almacenamiento, consulta [`docs/spec/02-architecture.md`](../spec/02-architecture.md).

## Cómo encaja con RAG y `MEMORY.md`

SaveSlot complementa la memoria vectorial y las notas en markdown en lugar de reemplazarlas: usa RAG para el recuerdo semántico difuso y SaveSlot para los hechos estructurados que requieren cálculos exactos, estado compartido entre agentes y auditabilidad.

| | Punto fuerte | Conteos exactos y SQL | Compartido entre agentes | Historial y evidencia original |
|---|---|---|---|---|
| Memoria vectorial / RAG | Recuperación semántica difusa | No | Varía | Normalmente no |
| `MEMORY.md` / archivos planos | Preferencias y notas ligeras | No | Manual | No |
| Base de datos convencional | Estado actual de una app | Sí | Propia de una app | No integrado |
| **SaveSlot** | **Hechos estructurados y líneas de tiempo** | **Sí** | **Sí (MCP + HTTP)** | **Cada escritura** |

## Hosts compatibles

| Host | Cómo se añade |
|---|---|
| Claude Code | `saveslot setup` lo añade |
| Codex | `saveslot setup` lo añade |
| Cursor | `saveslot connect cursor` imprime la configuración para pegar |
| Claude Desktop | `saveslot connect claude-desktop` imprime la configuración para pegar |
| VS Code (GitHub Copilot Chat, Agent mode) | `saveslot connect vscode` imprime el comando a ejecutar (`code --add-mcp …`) |

Para ChatGPT, Claude en la web y otros hosts que solo se conectan a un despliegue alojado, consulta [saveslot.ai/agent-plugins/](https://saveslot.ai/agent-plugins/).

En local, los agentes se conectan por `saveslot mcp` (stdio). En modo servidor, se conectan por MCP remoto (OAuth, o un token de `saveslot connect http` para Cursor; ver [`06-cli.md`](../spec/06-cli.md) §3.2). Los scripts y conectores usan HTTP; las personas usan la CLI `saveslot`.

## Estado

SaveSlot está antes de la versión 1.0, por lo que las interfaces pueden cambiar entre versiones menores. Funciona en modo local y en modo servidor alojado o autoalojado. Consulta la [última versión](https://github.com/fluxvita/saveslot/releases/latest) para ver la versión actual y su contenido.

## Documentación

Las ediciones en inglés (`docs/`) y chino (`docs/zh-CN/`) se mantienen sincronizadas ([`docs/README.md`](../README.md)). Cuando la guía y la especificación difieren, prevalece la especificación.

- **Nuevo en SaveSlot:** [`docs/guide/`](../guide/README.md) — problema, recorrido completo, conceptos y arquitectura.
- **Conectar un agente o app:** [Guía de integración](../integration/README.md).
- **Reglas y contratos exactos:** [`docs/spec/`](../spec/README.md).
- **Ejemplos ejecutables:** [`examples/`](../../examples/) — flujos MCP locales para conciliación de facturas y acciones externas en dos fases.

## Ayuda y contribuciones

- **Preguntas:** [Discussions](https://github.com/fluxvita/saveslot/discussions) · **Errores y tareas:** [Issues](https://github.com/fluxvita/saveslot/issues) (ver [`SUPPORT.md`](../../.github/SUPPORT.md))
- **Seguridad:** reporta de forma privada según [`SECURITY.md`](../../.github/SECURITY.md)
- **Contribuir:** [`CONTRIBUTING.md`](../../CONTRIBUTING.md) · **Gobernanza:** [`GOVERNANCE.md`](../project/GOVERNANCE.md) · **Código de conducta:** [`CODE_OF_CONDUCT.md`](../../.github/CODE_OF_CONDUCT.md)

## Desarrollo

Empieza por la [guía de desarrollo](../development.md) para preparar el entorno, ejecutar validaciones y probar en local. La organización del código se explica en el [capítulo 12 de la guía](../guide/12-contributing.md) y en [`02-architecture.md`](../spec/02-architecture.md). Para agentes: sigue [`AGENTS.md`](../../AGENTS.md).

## Licencia

[Apache-2.0](../../LICENSE) tanto para el código como para la documentación. El uso del nombre y el logotipo se rige por [`TRADEMARKS.md`](../project/TRADEMARKS.md).
