/**
 * Interfaz web de tareator: una terminal hterm que reproduce la CLI en el navegador.
 *
 * Las tareas y el registro de acciones se guardan en `localStorage` y pueden
 * importarse y exportarse como ficheros `.todotxt`.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "tareator:web:v1";
  const MARKS = {
    done: "[x]",
    wip: "[/]",
    "to-do": "[ ]",
  };
  const EMOJI_MARKS = {
    done: "❌",
    wip: "🔘",
    "to-do": "⚪️",
  };
  const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  const ROW_LEFT_COLUMNS = 1; // margen izquierdo de x-row (1ch)
  const MARK_COLUMNS = 5;     // "[" + emoji + "]"
  const ROW_HEIGHT_EM = 1;
  const EMOJI_EM = 1;
  const GRAY = "\x1b[38;5;242m"; // #6c6c6c
  const RESET = "\x1b[0m";

  /**
   * Mide la tinta de un texto dibujado en un canvas con fuente de 100px.
   *
   * @param {string} text Texto (o emoji) que se mide.
   * @param {string} family Lista de familias tipográficas (`font-family`).
   * @returns {{size: number, center: number}} Lado visible en px (mayor de ancho y alto)
   *   y centro vertical de la tinta sobre la línea base, ambos para fuente de 100px.
   */
  function inkBox(text, family) {
    const side = 300;
    const baseline = 200;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.font = `100px ${family}`;
    context.textBaseline = "alphabetic";
    context.fillText(text, 50, baseline);
    const { data } = context.getImageData(0, 0, side, side);
    let minX = side, maxX = -1, minY = side, maxY = -1;
    for (let pixel = 0; pixel < side * side; pixel++) {
      if (data[pixel * 4 + 3] > 20) {
        const x = pixel % side;
        const y = Math.floor(pixel / side);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
    return {
      size: Math.max(maxX - minX, maxY - minY) + 1,
      center: baseline - (minY + maxY) / 2,
    };
  }

  const EMOJI_SCALE = {
    done: 1,
    wip: inkBox(EMOJI_MARKS["to-do"], EMOJI_FONT).size / inkBox(EMOJI_MARKS.wip, EMOJI_FONT).size || 1,
    "to-do": 1,
  };
  document.documentElement.style.setProperty("--emoji-font", EMOJI_FONT);
  document.documentElement.style.setProperty("--wip-scale", String(EMOJI_SCALE.wip));

  const DEFAULT_STATE = {
    entries: [
      { type: "task", text: "Marcar como hecha esta primera tarea con su número", status: "to-do" },
      { type: "task", text: "Terminar esta tarea en progreso", status: "wip" },
      { type: "task", text: "Abrir terminator web", status: "done" },
    ],
    register: [],
  };

  /**
   * Copia profunda de un valor serializable en JSON.
   *
   * @template T
   * @param {T} value Valor que se copia.
   * @returns {T} Copia independiente.
   */
  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /**
   * Valida y normaliza el estado leído de `localStorage`.
   *
   * Descarta entradas sin texto, conserva los proyectos (`type: "project"`), sustituye
   * los estados desconocidos de las tareas por `to-do` y conserva `doneDate` solo si
   * es una fecha `yyyy-mm-dd`.
   *
   * @param {{entries: Array, register: Array}} value Estado guardado.
   * @returns {{entries: Array, register: Array}} Estado normalizado.
   * @throws {Error} Si el formato no es el esperado.
   */
  function normalizeState(value) {
    if (!value || !Array.isArray(value.entries) || !Array.isArray(value.register)) {
      throw new Error("Formato de datos inválido");
    }

    const entries = value.entries
      .filter((entry) => entry && typeof entry.text === "string")
      .map((entry) => {
        return {
          type: "task",
          text: entry.text.trim(),
          status: Object.hasOwn(MARKS, entry.status) ? entry.status : "to-do",
          doneDate:
            entry.status === "done" && /^\d{4}-\d{2}-\d{2}$/.test(entry.doneDate)
              ? entry.doneDate
              : "",
        };
      })
      .filter((entry) => entry.text);

    const register = value.register
      .filter(
        (row) =>
          row &&
          typeof row.timestamp === "string" &&
          typeof row.action === "string",
      )
      .map((row) => ({ timestamp: row.timestamp, action: row.action }));

    return { entries, register };
  }

  /**
   * Carga el estado guardado en el navegador; si no hay o es inválido, usa el de ejemplo.
   *
   * @returns {{entries: Array, register: Array}} Estado de la aplicación.
   */
  function loadState() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? normalizeState(JSON.parse(stored)) : clone(DEFAULT_STATE);
    } catch (error) {
      console.error("No se pudo cargar tareator web", error);
      return clone(DEFAULT_STATE);
    }
  }

  /**
   * Guarda el estado en `localStorage`.
   *
   * @param {{entries: Array, register: Array}} state Estado de la aplicación.
   */
  function saveState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  /**
   * Formatea una fecha como `yyyy-mm-ddTHH:MM:SS` (hora local), como el registro de la CLI.
   *
   * @param {Date} now Momento que se formatea.
   * @returns {string} Marca de tiempo.
   */
  function timestampFor(now) {
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    return `${date}T${now.toTimeString().slice(0, 8)}`;
  }

  /**
   * Clave con la que se ordena una tarea: su línea en formato todo.txt.
   *
   * @param {{text: string, status: string, doneDate?: string}} entry Tarea.
   * @returns {string} Línea todo.txt de la tarea (`x fecha texto`, `[/] texto` o `texto`).
   */
  function taskSortKey(entry) {
    if (entry.status === "done") {
      return `x ${entry.doneDate || timestampFor(new Date()).slice(0, 10)} ${entry.text}`;
    }
    if (entry.status === "wip") {
      return `[/] ${entry.text}`;
    }
    return entry.text;
  }

  /**
   * Tareas en el orden en que se muestran (ordenadas sin distinguir mayúsculas).
   *
   * @param {{entries: Array}} state Estado de la aplicación.
   * @returns {Array<{entry: Object}>} Tareas; el número que ve la persona es su posición.
   */
  function displayedTasks(state) {
    return state.entries
      .map((entry) => ({ entry }))
      .filter(({ entry }) => entry.type === "task")
      .sort((left, right) => {
        const leftKey = taskSortKey(left.entry).toLowerCase();
        const rightKey = taskSortKey(right.entry).toLowerCase();
        if (leftKey < rightKey) {
          return -1;
        }
        if (leftKey > rightKey) {
          return 1;
        }
        return 0;
      });
  }

  /**
   * Líneas que se imprimen para mostrar la lista de tareas.
   *
   * Empieza con una línea vacía; las completadas salen en gris.
   *
   * @param {{entries: Array}} state Estado de la aplicación.
   * @returns {string[]} Líneas de la lista.
   */
  function taskList(state) {
    const tasks = displayedTasks(state);
    const lines = [""];

    for (const [index, { entry }] of tasks.entries()) {
      const row = `${index}.${MARKS[entry.status].padEnd(MARK_COLUMNS)} ${entry.text}`;
      lines.push(entry.status === "done" ? `${GRAY}${row}${RESET}` : row);
    }

    lines.push("");
    return lines;
  }

  /**
   * Líneas de la ayuda corta (`h`).
   *
   * @returns {string[]} Líneas de texto.
   */
  function helpText() {
    return [
      'la herramienta "tareator" responde interactivamente a lo que escribas. por ejemplo:',
      "",
      'una tarea pendiente         añade "una tarea pendiente" a la lista de tareas',
      "",
      '*lo que acabo de hacer      añade "lo que acabo de hacer" al registro de acciones',
      "1                           marca la tarea pendiente 1 como hecha",
      ".5                          marca la tarea 5 como en progreso (si había otra en progreso, esa vuelve a pendiente)",
      "",
      "escribe 'hh' para mostrar la ayuda más detallada.",
    ];
  }

  /**
   * Líneas de la ayuda detallada (`hh`), que incluye la corta.
   *
   * @returns {string[]} Líneas de texto.
   */
  function detailedHelpText() {
    return [
      "tareator v3.1, de @jartigag (https://github.com/jartigag/tareator)",
      "",
      "-----",
      "",
      "el funcionamiento de tareator se basa en una lista de tareas y un registro",
      "de acciones. en esta versión web, ambos se guardan en este navegador.",
      "",
      "comandos disponibles: /registro, /clear y /deshacer.",
      "los botones Importar y Exportar usan ficheros en formato todo-txt.",
      "",
      ...helpText(),
    ];
  }

  /**
   * Cambia el estado de una tarea (`done` o `wip`).
   *
   * Solo puede haber una tarea en progreso: si se marca otra, la anterior vuelve a `to-do`.
   *
   * @param {{entries: Array}} state Estado de la aplicación.
   * @param {number} displayedIndex Número de la tarea tal y como se muestra.
   * @param {"done"|"wip"} status Estado nuevo.
   * @param {Date} now Momento del cambio.
   * @returns {{lines: string[], action?: string}} Líneas que se imprimen y, si procede,
   *   la acción que se debe anotar en el registro.
   */
  function setStatus(state, displayedIndex, status, now) {
    const tasks = displayedTasks(state);
    if (!Number.isInteger(displayedIndex) || !tasks[displayedIndex]) {
      return { lines: ["[!] número inválido"] };
    }

    const selected = tasks[displayedIndex].entry;
    if (selected.status === "done") {
      return {
        lines: [`[!] '${selected.text}' ya está marcada como hecha`],
      };
    }

    if (status === "wip" && selected.status === "wip") {
      return {
        lines: [
          `[!] aunque '${selected.text}' ya estaba marcada como en progreso, se registrará esta acción con la hora actual`,
          `[/] has marcado '${selected.text}' como en progreso a las ${timeOfDay(now)}`,
        ],
        action: `[/] ${selected.text}`,
      };
    }

    if (status === "wip") {
      for (const task of tasks) {
        if (task.entry.status === "wip") {
          task.entry.status = "to-do";
        }
      }
    }

    selected.status = status;
    selected.doneDate = status === "done" ? timestampFor(now).slice(0, 10) : "";
    return {
      lines: [
        ...taskList(state),
        `${status === "done" ? "[x]" : "[/]"} has marcado '${selected.text}' como ${
          status === "done" ? "hecha" : "en progreso"
        } a las ${timeOfDay(now)}`,
      ],
      action: `${status === "done" ? "[x]" : "[/]"} ${selected.text}`,
    };
  }

  /**
   * Hora local en formato `HH:MM:SS`.
   *
   * @param {Date} [now] Momento que se formatea.
   * @returns {string} Hora.
   */
  function timeOfDay(now) {
    return now.toTimeString().slice(0, 8);
  }

  /**
   * Anota una acción en el registro.
   *
   * @param {{entries: Array, register: Array}} state Estado de la aplicación.
   * @param {string} action Texto de la acción.
   * @param {Date} now Momento en que se registra.
   * @returns {string[]} Líneas que se imprimen.
   */
  function registerAction(state, action, now) {
    state.register.push({ timestamp: timestampFor(now), action: `[+] ${action}` });
    return [
      ...taskList(state),
      `[+] has registrado '${action}' a las ${timeOfDay(now)}`,
    ];
  }

  /**
   * Interpreta lo escrito en el prompt.
   *
   * Cubre la ayuda (`h`, `hh`), las acciones (`*texto`), los proyectos (`#nombre`), los
   * números (completar), `.N` (en progreso), `/registro`, `/clear`, `/deshacer` y el
   * texto libre (nueva tarea pendiente).
   *
   * @param {{entries: Array, register: Array}} state Estado de la aplicación (se modifica).
   * @param {string} command Texto escrito.
   * @param {Date} now Momento en que se escribió.
   * @returns {string[]|{pendingConfirmation: {prompt: string, confirm: Function, reject: string[]}}}
   *   Líneas que se imprimen, o una confirmación pendiente.
   */
  function commandResult(state, command, now) {
    if (!command) {
      return taskList(state);
    }
    if (command === "h") {
      return [
        ...taskList(state),
        "qué estás haciendo? ('h' para mostrar ayuda, Intro para recargar)",
        ">> h",
        ...helpText(),
      ];
    }
    if (command === "hh") {
      return [
        ...taskList(state),
        "qué estás haciendo? ('h' para mostrar ayuda, Intro para recargar)",
        ">> hh",
        ...detailedHelpText(),
      ];
    }
    if (command.startsWith("*")) {
      const action = command.slice(1).trim();
      if (!action) {
        return taskList(state);
      }
      return {
        pendingConfirmation: {
          prompt: `registrar acción '${action}'? [S/n]`,
          confirm: () => registerAction(state, action, now),
          reject: ["[-] no añadido"],
        },
      };
    }
    if (command.startsWith("#") && command.slice(1).trim()) {
      state.entries.push({ type: "project", text: command.slice(1).trim() });
      return taskList(state);
    }
    if (/^\d+$/.test(command)) {
      const result = setStatus(state, Number(command), "done", now);
      if (result.action) {
        state.register.push({ timestamp: timestampFor(now), action: result.action });
      }
      return result.lines;
    }
    if (command.startsWith(".")) {
      if (!/^\.\d+$/.test(command)) {
        return ["[!] número inválido"];
      }
      const result = setStatus(state, Number(command.slice(1)), "wip", now);
      if (result.action) {
        state.register.push({ timestamp: timestampFor(now), action: result.action });
      }
      return result.lines;
    }
    if (command === "/registro") {
      return state.register.map((row) => `${row.timestamp},${row.action}`);
    }
    if (command === "/clear") {
      state.entries = state.entries.filter(
        (entry) => entry.type !== "task" || entry.status !== "done",
      );
      return [...taskList(state), "[+] has limpiado las tareas completadas"];
    }
    if (command === "/deshacer") {
      if (!state.register.length) {
        return [];
      }
      const last = state.register[state.register.length - 1];
      return {
        pendingConfirmation: {
          prompt: `última acción:\n${last.timestamp},${last.action}\neliminar esta acción? [S/n]`,
          confirm: () => {
            state.register.pop();
            return ["[+] has eliminado la última acción"];
          },
          reject: ["[-] no eliminada"],
        },
      };
    }
    if (command.length === 1) {
      return taskList(state);
    }

    state.entries.push({ type: "task", text: command, status: "to-do" });
    return taskList(state);
  }

  /**
   * Convierte el contenido de un fichero todo.txt en tareas.
   *
   * Ignora líneas vacías y comentarios (`#`). Reconoce `[/] texto` (en progreso) y
   * `x [fecha] texto` (completada).
   *
   * @param {string} text Contenido del fichero.
   * @returns {Array<{type: "task", text: string, status: string, doneDate?: string}>} Tareas.
   */
  function parseTodoTxt(text) {
    const entries = [];

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }

      if (line === "[/]" || line.startsWith("[/] ")) {
        const task = line.slice(3).trim();
        if (task) {
          entries.push({ type: "task", text: task, status: "wip" });
        }
        continue;
      }

      if (line.startsWith("x ")) {
        let task = line.slice(2).trim();
        let doneDate = "";
        const dateMatch = task.match(/^(\d{4}-\d{2}-\d{2})\s+/);
        if (dateMatch) {
          const parsedDate = new Date(`${dateMatch[1]}T00:00:00Z`);
          if (
            !Number.isNaN(parsedDate.getTime()) &&
            parsedDate.toISOString().slice(0, 10) === dateMatch[1]
          ) {
            doneDate = dateMatch[1];
            task = task.slice(dateMatch[0].length).trim();
          }
        }
        if (task) {
          entries.push({ type: "task", text: task, status: "done", doneDate });
        }
        continue;
      }

      entries.push({ type: "task", text: line, status: "to-do" });
    }

    return entries;
  }

  /**
   * Serializa las tareas en formato todo.txt (una por línea).
   *
   * @param {{entries: Array}} state Estado de la aplicación.
   * @returns {string} Contenido del fichero, o cadena vacía si no hay tareas.
   */
  function todoTxtFor(state) {
    const today = timestampFor(new Date()).slice(0, 10);
    const tasks = state.entries
      .filter((entry) => entry.type === "task")
      .map((entry) => {
        if (entry.status === "done") {
          return `x ${entry.doneDate || today} ${entry.text}`;
        }
        if (entry.status === "wip") {
          return `[/] ${entry.text}`;
        }
        return entry.text;
      })
      .join("\n");
    return tasks ? `${tasks}\n` : "";
  }

  /**
   * Descarga las tareas como `tareator-yyyy-mm-dd.todotxt`.
   *
   * @param {{entries: Array}} state Estado de la aplicación.
   */
  function downloadTodoTxt(state) {
    const blob = new Blob([todoTxtFor(state)], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tareator-${timestampFor(new Date()).slice(0, 10)}.todotxt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  /**
   * Fija en un documento el alto y el margen de las filas de hterm (una sola vez).
   *
   * @param {Document} targetDocument Documento de la página o del iframe de hterm.
   */
  function applyRowStyles(targetDocument) {
    if (!targetDocument || targetDocument.getElementById("tareator-row-style")) {
      return;
    }

    const style = targetDocument.createElement("style");
    style.id = "tareator-row-style";
    style.textContent = `
      x-row {
        display: block !important;
        height: ${ROW_HEIGHT_EM}em !important;
        line-height: ${ROW_HEIGHT_EM}em !important;
        margin-left: 1ch !important;
        overflow: hidden !important;
      }
      x-row span {
        line-height: inherit !important;
        vertical-align: top !important;
      }
      .cursor-node {
        margin-left: 1ch !important;
        margin-top: 2px !important;
      }
    `;
    (targetDocument.head || targetDocument.documentElement).appendChild(style);
  }

  /**
   * Crea el controlador que une el estado, el terminal hterm y el menú de emojis.
   *
   * @returns {{initialize: Function, importFile: Function, pasteFromClipboard: Function,
   *   toggleTaskMenu: Function, send: Function, exportState: Function}} API del controlador.
   */
  function createTerminalController() {
    let state = loadState();
    let line = "";
    let pendingConfirmation = null;
    let io = null;
    let terminal = null;
    const taskMenu = document.querySelector("#task-menu");
    const taskMenuToggle = document.querySelector("#task-menu-toggle");
    let listShown = false;
    let marksVisible = false;

    /**
     * Dibuja (o vacía) los botones emoji superpuestos a cada tarea de la lista.
     *
     * Solo se pintan mientras el menú está visible y el terminal muestra la lista.
     */
    function renderTaskMenu() {
      taskMenu.replaceChildren();
      taskMenuToggle.disabled = !listShown;
      taskMenu.hidden = !listShown || !marksVisible;

      if (!listShown || !terminal) {
        return;
      }

      const port = terminal.scrollPort_;
      const rowHeight = port.characterSize.height;
      const characterWidth = port.characterSize.width;

      const screen = getComputedStyle(port.screen_);
      const fontSize = port.getFontSize() || 15;
      const textCenter = (inkBox("x", screen.fontFamily).center * fontSize) / 100;

      // taskList(state) empieza con [""] (1 línea vacía antes de la tarea 0)
      taskMenu.style.top = "0";
      taskMenu.style.marginTop = `${ROW_HEIGHT_EM * rowHeight}px`;
      taskMenu.style.font = `${fontSize}px/${rowHeight}px ${screen.fontFamily}`;
      taskMenu.style.setProperty("--terminal-bg", screen.backgroundColor);

      if (!marksVisible) {
        return;
      }

      for (const [index, { entry }] of displayedTasks(state).entries()) {
        const markLeft = (ROW_LEFT_COLUMNS + String(index).length + 1) * characterWidth;

        const circle = document.createElement("button");
        const emoji = document.createElement("span");
        emoji.className = entry.status === "wip" ? "emoji-wip" : "emoji";
        emoji.textContent = EMOJI_MARKS[entry.status];

        const emojiPx = fontSize * EMOJI_EM * EMOJI_SCALE[entry.status];
        emoji.style.verticalAlign = `${textCenter - (inkBox(emoji.textContent, EMOJI_FONT).center * emojiPx) / 100}px`;

        circle.append("[", emoji, "]");
        circle.type = "button";
        circle.className = "task-mark";
        circle.disabled = entry.status === "done";
        circle.setAttribute("aria-label", `Tarea ${index}: ${entry.text}`);
        circle.style.setProperty("--emoji-em", EMOJI_EM);
        Object.assign(circle.style, {
          top: `${index * rowHeight}px`,
          height: `${rowHeight}px`,
          left: `${markLeft}px`,
          width: `${MARK_COLUMNS * characterWidth}px`,
        });

        circle.addEventListener("click", () => {
          if (entry.status === "wip") {
            selectTask(index, true);
          } else if (entry.status === "to-do") {
            selectTask(index, false);
          }
        });

        taskMenu.append(circle);
      }
    }

    /**
     * Escribe texto en el terminal como si lo tecleara la persona (el `\n` equivale a Intro).
     *
     * @param {string} text Texto que se envía.
     */
    function send(text) {
      if (io) {
        onPaste(text);
        document.querySelector("#terminal").focus({ preventScroll: true });
      }
    }

    /**
     * Muestra u oculta los botones emoji de las tareas.
     */
    function toggleTaskMenu() {
      if (taskMenuToggle.disabled) {
        return;
      }
      marksVisible = !marksVisible;
      taskMenuToggle.setAttribute("aria-expanded", String(marksVisible));
      renderTaskMenu();
    }

    /**
     * Cambia el estado de una tarea simulando el comando correspondiente.
     *
     * @param {number} index Número de la tarea tal y como se muestra.
     * @param {boolean} [markDone=false] `true` para completarla; `false` para ponerla en progreso.
     * @returns {string} Emoji del estado nuevo.
     */
    function selectTask(index, markDone = false) {
      send(`${markDone ? "" : "."}${index}\n`);
      return EMOJI_MARKS[markDone ? "done" : "wip"];
    }

    /**
     * Borra la pantalla del terminal y coloca el cursor arriba a la izquierda.
     */
    function clearTerminal() {
      io.print("\x1b[2J\x1b[H");
    }

    /**
     * Columnas que ocupa un texto en el terminal.
     *
     * Ignora las secuencias de color ANSI y cuenta dos columnas para los caracteres anchos.
     *
     * @param {string} rawText Texto que se mide.
     * @returns {number} Número de columnas.
     */
    function columnsOf(rawText) {
      const text = rawText.replace(/\x1b\[[0-9;]*m/g, "");
      const wideCharacters =
        text.match(/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g) || [];
      return text.length + wideCharacters.length;
    }

    /**
     * Ensancha el terminal si `text` no cabe en una sola fila.
     *
     * @param {string} text Línea que se va a escribir.
     */
    function ensureTerminalWidth(text) {
      const requiredWidth = columnsOf(text) + 1;
      if (requiredWidth > terminal.screenSize.width) {
        terminal.setWidth(requiredWidth);
      }
    }

    /**
     * Sustituye el contenido del terminal por `lines`.
     *
     * También detecta si se está mostrando la lista de tareas para actualizar el menú de emojis.
     *
     * @param {string[]} lines Líneas que se imprimen.
     */
    function write(lines) {
      for (const lineText of lines) {
        ensureTerminalWidth(lineText);
      }
      clearTerminal();
      for (const lineText of lines) {
        io.println(lineText);
      }
      listShown =
        lines.length >= 2 &&
        lines[0] === "" &&
        (lines.length === 2 || /^(?:\x1b\[[0-9;]*m)?0\.\[/.test(lines[1]));
      renderTaskMenu();
    }

    /**
     * Imprime el mensaje del prompt (`qué estás haciendo?`) y el indicador `>> `.
     */
    function prompt() {
      const promptText = "qué estás haciendo? ('h' para mostrar ayuda, Intro para recargar)";
      ensureTerminalWidth(promptText);
      io.println(promptText);
      io.print(">> ");
    }

    /**
     * Aplica el resultado de un comando: imprime líneas o inicia una confirmación.
     *
     * @param {string[]|{pendingConfirmation: Object}} result Resultado de `commandResult`.
     */
    function applyResult(result) {
      if (Array.isArray(result)) {
        write(result);
      } else if (result.pendingConfirmation) {
        pendingConfirmation = result.pendingConfirmation;
        write([result.pendingConfirmation.prompt]);
      }
    }

    /**
     * Ejecuta la línea escrita (o responde a una confirmación pendiente) y guarda el estado.
     *
     * @param {string} input Línea escrita.
     * @param {Date} now Momento en que se escribió.
     */
    function execute(input, now) {
      if (pendingConfirmation) {
        const answer = input.toLowerCase();
        if (answer === "" || answer.startsWith("s") || answer.startsWith("y")) {
          applyResult(pendingConfirmation.confirm());
          saveState(state);
        } else {
          write(pendingConfirmation.reject);
        }
        pendingConfirmation = null;
      } else {
        applyResult(commandResult(state, input, now));
        saveState(state);
      }
    }

    /**
     * Procesa una tecla: Intro ejecuta la línea, retroceso borra y el resto se añade a la línea.
     *
     * @param {string} value Tecla recibida de hterm.
     */
    function onKeystroke(value) {
      if (value === "\r") {
        io.println("");
        execute(line, new Date());
        line = "";
        prompt();
      } else if (value === "\x7f" || value === "\b") {
        if (line.length > 0) {
          line = Array.from(line).slice(0, -1).join("");
          io.print("\b \b");
        }
      } else if (value.length === 1) {
        ensureTerminalWidth(`>> ${line}${value}`);
        line += value;
        io.print(value);
      }
    }

    /**
     * Procesa texto pegado como si se hubiera tecleado (los saltos de línea ejecutan la línea).
     *
     * @param {string} value Texto pegado.
     */
    function onPaste(value) {
      for (const character of value.replace(/\r\n?/g, "\n")) {
        onKeystroke(character === "\n" ? "\r" : character);
      }
    }

    /**
     * Instala copiar/pegar y el foco del teclado móvil en la página y en los iframes de hterm.
     *
     * @param {HTMLElement} terminalContainer Contenedor del terminal.
     */
    function installClipboardHandlers(terminalContainer) {
      const observedDocuments = new WeakSet();
      const observedFrames = new WeakSet();
      const observedKeyboardDocuments = new WeakSet();

      /**
       * Indica si un evento de portapapeles proviene del terminal.
       *
       * @param {Event} event Evento `copy` o `paste`.
       * @returns {boolean} `true` si el origen es el terminal.
       */
      function isTerminalEvent(event) {
        return (event.composedPath?.() || [event.target]).some((target) =>
          target === terminalContainer ||
          target.matches?.('x-screen, [role="textbox"]')
        );
      }

      /**
       * Da el foco al `textarea` oculto de hterm para que aparezca el teclado en móviles.
       *
       * @param {Document} targetDocument Documento que contiene el terminal.
       */
      function focusMobileTextarea(targetDocument) {
        const screen = targetDocument.querySelector('x-screen[role="textbox"]');
        const textarea = screen?.querySelector("textarea");
        if (!textarea) {
          return;
        }
        textarea.tabIndex = 0;
        textarea.focus({ preventScroll: true });
      }

      /**
       * Enfoca el `textarea` al tocar el terminal (una sola vez por documento).
       *
       * @param {Document} targetDocument Documento que contiene el terminal.
       */
      function bindMobileKeyboard(targetDocument) {
        if (!targetDocument || observedKeyboardDocuments.has(targetDocument)) {
          return;
        }
        observedKeyboardDocuments.add(targetDocument);

        targetDocument.addEventListener("pointerdown", (event) => {
          const path = event.composedPath?.() || [event.target];
          const hitTerminal = path.some((el) =>
            el === terminalContainer ||
            el?.matches?.('x-screen, [role="textbox"], .cursor-node')
          );

          if (hitTerminal) {
            focusMobileTextarea(targetDocument);
          }
        }, { capture: true });
      }

      /**
       * Prepara un documento: estilos de fila, teclado móvil y manejadores de copiar y pegar.
       *
       * @param {Document|null} targetDocument Documento de la página o de un iframe.
       */
      function bindClipboardDocument(targetDocument) {
        if (!targetDocument) {
          return;
        }
        applyRowStyles(targetDocument);
        const alreadyObserved = observedDocuments.has(targetDocument);
        if (!alreadyObserved) {
          observedDocuments.add(targetDocument);
        }

        bindMobileKeyboard(targetDocument);

        if (!alreadyObserved) {
          targetDocument.addEventListener("copy", (event) => {
            if (!isTerminalEvent(event)) {
              return;
            }
            const selectedText = targetDocument.getSelection()?.toString();
            if (selectedText && event.clipboardData) {
              event.clipboardData.setData("text/plain", selectedText);
              event.preventDefault();
            }
          }, true);
          targetDocument.addEventListener("paste", (event) => {
            if (!isTerminalEvent(event)) {
              return;
            }
            const pastedText = event.clipboardData?.getData("text/plain");
            if (pastedText) {
              event.preventDefault();
              onPaste(pastedText);
            }
          }, true);
        }
      }

      /**
       * Prepara los iframes de hterm que existan o aparezcan en la página.
       */
      function bindTerminalFrames() {
        const frames = new Set([
          ...terminalContainer.querySelectorAll("iframe"),
          ...document.querySelectorAll("iframe"),
        ]);
        for (const frame of frames) {
          if (observedFrames.has(frame)) {
            continue;
          }
          observedFrames.add(frame);
          frame.addEventListener("load", () => {
            bindClipboardDocument(frame.contentDocument);
          });
          bindClipboardDocument(frame.contentDocument);
        }
      }

      bindClipboardDocument(document);
      bindTerminalFrames();
      const observer = new MutationObserver(bindTerminalFrames);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }

    /**
     * Pega el contenido del portapapeles en el terminal (botón «Pegar»).
     *
     * Avisa si el navegador no permite leer el portapapeles.
     *
     * @returns {Promise<void>}
     */
    async function pasteFromClipboard() {
      const clipboard = window.navigator?.clipboard;
      if (!clipboard?.readText) {
        window.alert(
          "[!] este navegador no permite leer el portapapeles. Usa la opción Pegar de la barra.",
        );
        return;
      }

      try {
        const pastedText = await clipboard.readText();
        if (pastedText) {
          onPaste(pastedText);
        }
      } catch (error) {
        console.error("No se pudo leer el portapapeles", error);
        window.alert(
          "[!] no se pudo leer el portapapeles. Comprueba los permisos del navegador.",
        );
      }
    }

    /**
     * Crea el terminal hterm, ajusta el alto de las filas e imprime la lista de tareas.
     *
     * @param {{Terminal: Function}} htermModule Módulo `hterm/terminal`.
     */
    function initialize(htermModule) {
      terminal = new htermModule.Terminal();
      const port = terminal.scrollPort_;
      const measureCharacterSize = port.measureCharacterSize.bind(port);
      port.measureCharacterSize = (weight) => {
        const size = measureCharacterSize(weight);
        size.height = Math.ceil((port.getFontSize() || 15) * ROW_HEIGHT_EM);
        return size;
      };
      const syncCharacterSize = port.syncCharacterSize.bind(port);
      port.syncCharacterSize = () => {
        syncCharacterSize();
        renderTaskMenu();
      };
      const terminalContainer = document.querySelector("#terminal");
      terminalContainer.replaceChildren();
      terminal.decorate(terminalContainer);
      terminal.setCursorColor("rgba(0, 255, 65, 0.5)");
      terminal.installKeyboard();
      installClipboardHandlers(terminalContainer);
      io = terminal.io.push();
      io.onVTKeystroke = onKeystroke;
      io.sendString = onPaste;
      document.querySelector("#paste-button").disabled = false;
      write(taskList(state));
      prompt();
    }

    /**
     * Sustituye las tareas por las de un fichero `.todotxt` (se conservan los proyectos).
     *
     * @param {File|undefined} file Fichero elegido.
     */
    function importFile(file) {
      if (!file) {
        return;
      }
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        try {
          const importedTasks = parseTodoTxt(String(reader.result));
          state.entries = [
            ...state.entries.filter((entry) => entry.type === "project"),
            ...importedTasks,
          ];
          saveState(state);
          if (io) {
            write(taskList(state));
          }
        } catch (error) {
          console.error("No se pudo importar tareator web", error);
          window.alert("[!] no se pudo importar el archivo .todotxt");
        }
      });
      reader.addEventListener("error", (error) => {
        console.error("No se pudo leer el archivo de tareas", error);
        window.alert("[!] no se pudo leer el archivo de tareas");
      });
      reader.readAsText(file);
    }

    return {
      initialize,
      importFile,
      pasteFromClipboard,
      toggleTaskMenu,
      send,
      exportState: () => downloadTodoTxt(state),
    };
  }

  const controller = createTerminalController();

  document.querySelector("#export-button").addEventListener("click", () => {
    controller.exportState();
  });
  document.querySelector("#paste-button").addEventListener("click", () =>
    controller.pasteFromClipboard()
  );
  document.querySelector("#task-menu-toggle").addEventListener("click", () =>
    controller.toggleTaskMenu()
  );
  for (const key of document.querySelectorAll(".key")) {
    key.addEventListener("click", () => controller.send(`${key.dataset.send}\n`));
  }
  document.querySelector("#import-button").addEventListener("click", () => {
    document.querySelector("#import-input").click();
  });
  document.querySelector("#import-input").addEventListener("change", (event) => {
    controller.importFile(event.target.files[0]);
    event.target.value = "";
  });

  window.addEventListener("load", () => {
    require(["hterm/terminal"], (htermTerminal) => {
      controller.initialize(htermTerminal);
    }, (error) => {
      const terminal = document.querySelector("#terminal");
      terminal.textContent =
        "No se pudo cargar hterm. Comprueba la conexión y recarga la página.";
      console.error("No se pudo cargar hterm", error);
    });
  });
}());
