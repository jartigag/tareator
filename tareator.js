(function () {
  "use strict";

  const STORAGE_KEY = "tareator:web:v1";
  const MARKS = {
    done: "[x]",
    wip: "[/]",
    "to-do": "[ ]",
  };
  const EMOJI_MARKS = {
    done: "❎",
    wip: "📌",
    "to-do": "⚪️",
  };
  const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  const TASK_LEFT_COLUMNS = 4; // margen izquierdo de "[⚪]"
  const MARK_COLUMNS = 6;      // puede ser "0. [ ]" o "99.[ ]"
  const ROW_HEIGHT_EM = window.matchMedia("(max-width: 700px)").matches ? 1.5 : 1.2; // 1.5 en pantalla móvil
  const LINES_BEFORE_TASKS = 1; // líneas vacías antes de la tarea 0 (taskList empieza con [""])
  const EMOJI_EM = 1;
  const GRAY = "\x1b[38;5;242m"; // #6c6c6c
  const RESET = "\x1b[0m";

  // mide la tinta de un texto en un canvas con fuente de 100px:
  // lado visible y centro vertical sobre la línea base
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

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeState(value) {
    if (!value || !Array.isArray(value.entries) || !Array.isArray(value.register)) {
      throw new Error("Formato de datos inválido");
    }

    const entries = value.entries
      .filter((entry) => entry && typeof entry.text === "string")
      .map((entry) => {
        const text = entry.text.trim();
        if (entry.type === "project") {
          return { type: "project", text };
        }
        return {
          type: "task",
          text,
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

    const intervals = Array.isArray(value.intervals)
      ? parseIntervals(value.intervals.map((interval) => String(interval.join?.("-"))).join(" "))
      : null;

    return intervals ? { entries, register, intervals } : { entries, register };
  }

  function loadState() {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored ? normalizeState(JSON.parse(stored)) : clone(DEFAULT_STATE);
    } catch (error) {
      console.error("No se pudo cargar tareator web", error);
      return clone(DEFAULT_STATE);
    }
  }

  function saveState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function timestampFor(now) {
    const date = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    return `${date}T${now.toTimeString().slice(0, 8)}`;
  }

  function taskSortKey(entry) {
    let text = /^\p{Emoji}/u.test(entry.text.trim())          ? '\u0001\u0001'+entry.text : entry.text; // Emojis primero
    text = /^[a-zA-Z0-9áéíóúÁÉÍÓÚñÑ]/.test(entry.text.trim()) ? '\u0001'+text : text;                   // Números y letras a continuación
    if (entry.status === "done") {
      return `x ${entry.doneDate || timestampFor(new Date()).slice(0, 10)} ${text}`;
    }
    if (entry.status === "wip") {
      return `\u0001\u0001\u0001[/] ${text}`;                                                           // 'En progreso' arriba
    }
    return text;
  }

  // Los proyectos de todo.txt (+proyecto) se imprimen como enlaces OSC 8 (hipervínculos de
  // terminal): ESC ] 8 ; ; URI BEL texto ESC ] 8 ; ; BEL. Al pulsarlos se filtra la lista.
  const LINK_PREFIX = "tareator:filter?q=";
  let activeFilter = ""; // +proyecto por el que se filtra la lista ("" = todas las tareas)

  // Etiqueta de todo.txt: +proyecto o @contexto (sin la puntuación que le sigue)
  const TAG = /(^|\s)([+@][\p{L}\p{N}_-]+)/gu;

  function linkProjects(text) {
    return text.replace(
      TAG,
      (_, space, tag) => `${space}\x1b]8;;${LINK_PREFIX}${encodeURIComponent(tag)}\x07${tag}\x1b]8;;\x07`,
    );
  }

  function hasProject(text, tag) {
    return [...text.matchAll(TAG)].some((match) => match[2].toLowerCase() === tag.toLowerCase());
  }

  function displayedTasks(state) {
    return state.entries
      .map((entry) => ({ entry }))
      .filter(({ entry }) => entry.type === "task")
      .filter(({ entry }) => !activeFilter || hasProject(entry.text, activeFilter))
      .sort((up, down) => {
        const upKey = taskSortKey(up.entry).toLowerCase();
        const downKey = taskSortKey(down.entry).toLowerCase();
        if (upKey < downKey) {
          return -1;
        }
        if (upKey > downKey) {
          return 1;
        }
        return 0;
      });
  }

  // Solo las líneas que muestran la lista de tareas llevan esta marca; únicamente entonces
  // se muestra #task-menu (no con la ayuda, un comando, una confirmación...).
  // El operador spread no copia la marca: [...taskList(state), "mensaje"] deja de ser una lista.
  const TASKS_SCREEN = Symbol("tasks-screen");

  function asTasksScreen(lines) {
    lines[TASKS_SCREEN] = true;
    return lines;
  }

  function taskList(state) {
    const tasks = displayedTasks(state);
    const lines = [""];

    if (activeFilter) {
      lines.pop();
      lines.push(
        tasks.length
          ? `[+] filtrando por ${activeFilter}`
          : `[-] no hay tareas con ${activeFilter}`,
        "",
      );
    }

    for (const [index, { entry }] of tasks.entries()) {
      const row = `${index}.${(index>9) ? "" : " "}${MARKS[entry.status]} ${linkProjects(entry.text)}`;
      lines.push(entry.status === "done" ? `${GRAY}${row}${RESET}` : row);
    }

    lines.push("");
    return asTasksScreen(lines);
  }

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
      "escribe 'hh' para mostrar la ayuda más detallada (comandos, registro de acciones, etc.)",
    ];
  }

  function detailedHelpText() {
    return [
      "tareator v3.1, de @jartigag (https://github.com/jartigag/tareator)",
      "",
      "-----",
      "",
      "funciona sobre dos ficheros:",
      " - una lista de tareas, en .todotxt o .md",
      " - un registro de acciones, en .csv",
      "para esta versión web, ambos se guardan en tu navegador.",
      "",
      "los botones Importar y Exportar usan ficheros en formato todo.txt.",
      "también soportan markdown (- [ ] tarea, - [/] tarea, - [x] tarea).",
      "desde la web se puede importar/exportar una lista de tareas.",
      "próximamente, el registro de acciones se exportará como hoja de cálculo.",
      "",
      "== ETIQUETAR TAREAS:",
      "las etiquetas +proyecto y @contexto en las tareas son enlaces: al pulsarlas se filtra la lista",
      "(y, al volver a pulsar, se quita el filtro)",
      "",
      "== COMANDOS:",
      "/registro, /commit, /intervalos, /filtro +proyecto|@contexto, /clear y /deshacer (el tabulador los completa)",
      "",
      ...helpText(),
    ];
  }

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
      lines: asTasksScreen([
        ...taskList(state),
        `${status === "done" ? "[x]" : "[/]"} has marcado '${selected.text}' como ${
          status === "done" ? "hecha" : "en progreso"
        } a las ${timeOfDay(now)}`,
      ]),
      action: `${status === "done" ? "[x]" : "[/]"} ${selected.text}`,
    };
  }

  function timeOfDay(now) {
    return now.toTimeString().slice(0, 8);
  }

  function registerAction(state, action, now) {
    state.register.push({ timestamp: timestampFor(now), action: `[+] ${action}` });
    return [
      ...taskList(state),
      `[+] has registrado '${action}' a las ${timeOfDay(now)}`,
    ];
  }

  // Intervalos de la jornada laboral (como intervals.template de la CLI): por defecto 09:00-17:00
  const DEFAULT_INTERVALS = [["09:00", "17:00"]];

  // "09:00-13:30 14:00-17:30" -> [["09:00", "13:30"], ["14:00", "17:30"]]; null si no es válido
  function parseIntervals(text) {
    const intervals = [];
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const match = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(word);
      if (!match) {
        return null;
      }
      const [startHour, startMinute, endHour, endMinute] = match.slice(1).map(Number);
      const start = startHour * 60 + startMinute;
      const end = endHour * 60 + endMinute;
      const previousEnd = intervals.length
        ? Number(intervals.at(-1)[1].slice(0, 2)) * 60 + Number(intervals.at(-1)[1].slice(3))
        : -1;
      if (startHour > 23 || endHour > 23 || startMinute > 59 || endMinute > 59 || start >= end || start < previousEnd) {
        return null;
      }
      const pad = (hour, minute) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
      intervals.push([pad(startHour, startMinute), pad(endHour, endMinute)]);
    }
    return intervals.length ? intervals : null;
  }

  function intervalsOf(state) {
    return state.intervals || DEFAULT_INTERVALS;
  }

  // --- /commit: reparte las acciones registradas en los intervalos de la jornada (como
  // dump_commit de la CLI) y genera una línea por acción para el time-tracker ---

  // primer #alias de un texto, sin signos de puntuación salvo "-"
  function aliasFromText(text) {
    const word = text.split(/\s+/).find((candidate) => candidate.startsWith("#"));
    return word ? word.replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~]/g, "") : "";
  }

  // redondea al cuarto de hora más cercano
  function roundTime(date) {
    const quarter = 15 * 60 * 1000;
    const discarded = ((date.getMinutes() % 15) * 60 + date.getSeconds()) * 1000;
    return new Date(date.getTime() - discarded + (discarded >= quarter / 2 ? quarter : 0));
  }

  // Publicadores (register2shptime y register2echo de la CLI): HH:MM si es hoy; si no, ISO 8601
  const PUBLISHERS = {
    shptime: (project, note, start, end, now) =>
      `shptime add -n ${project || "Otros"} -t "${note}" -s ${clock(start, now)} -e ${clock(end, now)}`,
    echo: (project, note, start, end, now) =>
      `echo "${note} from ${clock(start, now)} to ${clock(end, now)}${project ? ` #${project}` : ""}"`,
  };

  function clock(date, now) {
    return timestampFor(date).slice(0, 10) === timestampFor(now).slice(0, 10)
      ? timeOfDay(date).slice(0, 5)
      : timestampFor(date);
  }

  // actions: [{ date, note }] de la más antigua a la más reciente
  function dumpCommit(actions, intervals, publisher, now) {
    const lines = [];
    const dayOf = (date) => timestampFor(date).slice(0, 10);
    for (const day of [...new Set(actions.map((action) => dayOf(action.date)))].sort()) {
      const dayIntervals = intervals.map((interval) =>
        interval.map((hour) => new Date(`${day}T${hour.padStart(5, "0")}:00`)),
      );
      const dayActions = actions.filter((action) => dayOf(action.date) === day);
      let current = 0;
      let startTime = roundTime(dayIntervals[0][0]);

      for (const [index, action] of dayActions.entries()) {
        let endTime = roundTime(dayIntervals[current][1]);
        const project = aliasFromText(action.note);
        if (action.date < endTime) {
          endTime = index < dayActions.length - 1 ? roundTime(action.date) : endTime;
          lines.push(publisher(project, action.note, startTime, endTime, now));
          startTime = endTime;
        } else {
          lines.push(publisher(project, action.note, startTime, endTime, now));
          if (current < dayIntervals.length - 1) {
            current += 1;
          } else {
            break;
          }
        }
      }
    }
    return lines;
  }

  // Marcas del registro de acciones (como en register.csv de la CLI)
  const COMMITTED = "--committed until here--";
  const SESSION_MARKS = ["--open tareator--", "--close tareator--", COMMITTED];

  // Acciones registradas desde el último commit (de la más antigua a la más reciente)
  function actionsSinceLastCommit(state) {
    const lastCommit = state.register.map((row) => row.action).lastIndexOf(COMMITTED);
    return state.register
      .slice(lastCommit + 1)
      .filter((row) => !SESSION_MARKS.includes(row.action));
  }

  function commandResult(state, command, now) {
    if (!command) {
      activeFilter = "";
      return taskList(state);
    }
    if (command.toLowerCase() === "h") {
      return [
        ...taskList(state),
        "qué toca hacer? ('h' muestra ayuda, Intro recarga)",
        ">> h",
        ...helpText(),
      ];
    }
    if (command.toLowerCase() === "hh") {
      return [
        ...taskList(state),
        "qué toca hacer? ('h' muestra ayuda, Intro recarga)",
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
    if (command === "/commit" || command.startsWith("/commit ")) {
      const publisher = command.slice("/commit".length).trim() || "shptime";
      if (!PUBLISHERS[publisher]) {
        return ["[!] uso: /commit [shptime|echo]"];
      }
      const actions = actionsSinceLastCommit(state).map((row) => ({
        date: new Date(row.timestamp),
        note: row.action.replaceAll('"', "'"),
      }));
      if (!actions.length) {
        return ["[-] nada para hacer commit"];
      }
      const lines = dumpCommit(actions, intervalsOf(state), PUBLISHERS[publisher], now);
      if (!lines.length) {
        return ["[-] ningún intervalo de tu jornada laboral cubre esas acciones (/intervalos)"];
      }
      return {
        pendingConfirmation: {
          prompt: ["commit:", ...lines, "marcar estas acciones como publicadas? [S/n]"].join("\n"),
          confirm: () => {
            state.register.push({ timestamp: timestampFor(now), action: COMMITTED });
            return [`${lines.length} línea(s) de commit: ya puedes publicarlas en tu time-tracker`];
          },
          reject: ["[-] commit no marcado"],
        },
      };
    }
    if (command === "/intervalos" || command.startsWith("/intervalos ")) {
      const args = command.slice("/intervalos".length).trim();
      if (args) {
        const intervals = parseIntervals(args);
        if (!intervals) {
          return ["[!] uso: /intervalos 09:00-13:30 14:00-17:30 (en orden y sin solaparse)"];
        }
        state.intervals = intervals;
      }
      return [
        `intervalos de tu jornada laboral: ${intervalsOf(state).map((interval) => interval.join("-")).join(" ")}`,
        ...(args ? [] : ["(para cambiarlos: /intervalos 09:00-13:30 14:00-17:30)"]),
      ];
    }
    if (command === "/filtro" || command.startsWith("/filtro ")) {
      const project = command.slice("/filtro".length).trim();
      if (project && !/^[+@]/.test(project)) {
        return ["[!] uso: /filtro +proyecto o /filtro @contexto (sin argumento muestra todas las tareas)"];
      }
      activeFilter = project;
      return taskList(state);
    }
    if (command === "/registro") {
      return actionsSinceLastCommit(state).map((row) => `${row.timestamp},${row.action}`);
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
      activeFilter = "";
      return taskList(state);
    }

    activeFilter = "";
    state.entries.push({ type: "task", text: command, status: "to-do" });
    return taskList(state);
  }

  // Comandos que completa el tabulador (como complete_commands de la CLI)
  const COMMANDS = ["/registro", "/commit", "/intervalos", "/filtro", "/clear", "/deshacer"];

  function commonPrefix(words) {
    return words.reduce((prefix, word) => {
      let length = 0;
      while (length < prefix.length && prefix[length] === word[length]) {
        length += 1;
      }
      return prefix.slice(0, length);
    });
  }

  function parseTodoTxt(text) {
    const entries = [];

    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      const heading = /^##\s+(.+)$/.exec(line);
      if (heading) {
        entries.push({ type: "project", text: heading[1].trim() });
        continue;
      }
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

  // Lista de tareas en Markdown (como los ficheros .md de la CLI): "- [ ] tarea", "- [/] tarea"
  // (en progreso) y "- [x] tarea" (hecha); el resto de líneas se ignora
  function parseMarkdownTasks(text) {
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*-\s+\[([ xX/])\]\s*(.*?)\s*$/.exec(line);
      if (match && match[2]) {
        const status = { " ": "to-do", "/": "wip" }[match[1]] || "done";
        entries.push({ type: "task", text: match[2], status, ...(status === "done" ? { doneDate: "" } : {}) });
      }
    }
    return entries;
  }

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
    const headings = state.entries
      .filter((entry) => entry.type === "project")
      .map((entry) => `## ${entry.text}`)
      .join("\n");
    const lines = [tasks, headings].filter(Boolean).join("\n\n");
    return lines ? `${lines}\n` : "";
  }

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
        white-space: nowrap !important;
      }
      x-row span {
        line-height: inherit !important;
        vertical-align: top !important;
      }
      .cursor-node {
        margin-left: 1ch !important;
        margin-top: 2px !important;
      }
      .uri-node {
        color: #72a5ff;
        cursor: pointer;
        text-decoration: underline dotted;
      }
    `;
    (targetDocument.head || targetDocument.documentElement).appendChild(style);
  }

  // hterm 2.0.2 no implementa OSC 8 (hipervínculos). Se añade igual que en el hterm actual
  // (https://chromium.googlesource.com/apps/libapps/+/HEAD/hterm/docs/ControlSequences.md):
  // el manejador OSC 8 guarda el enlace en los atributos de texto y las celdas con enlace se
  // crean como <span class="uri-node">, que al pulsarse llaman a openLink(uri).
  function enableHyperlinks({ TextAttributes }, { VT }, openLink) {
    const proto = TextAttributes.prototype;
    const { reset, isDefault, createContainer, matchesContainer } = proto;
    proto.uri = null;
    proto.uriId = null;
    proto.reset = function () {
      reset.call(this);
      this.uri = null;
      this.uriId = null;
    };
    proto.isDefault = function () {
      return isDefault.call(this) && !this.uri;
    };
    proto.createContainer = function (text) {
      const node = createContainer.call(this, text);
      if (this.uri) {
        const { uri } = this;
        node.uri = uri;
        node.uriId = this.uriId;
        node.className = `${node.className} uri-node`.trim();
        node.title = decodeURIComponent(uri.slice(LINK_PREFIX.length));
        node.addEventListener("click", () => openLink(uri));
      }
      return node;
    };
    proto.matchesContainer = function (node) {
      return (
        matchesContainer.call(this, node) &&
        this.uri == node.uri &&
        this.uriId == node.uriId
      );
    };

    // OSC 8 ; id=ID ; URI: empieza el enlace; con URI vacío, lo termina
    VT.OSC["8"] = function (parseState) {
      const [params, uri] = parseState.args[0].split(";");
      const attributes = this.terminal.getTextAttributes();
      attributes.uri = uri || null;
      attributes.uriId = uri ? (params.match(/(?:^|:)id=([^:]*)/) || [])[1] || "" : null;
    };
  }

  const MOBILE_QUERY = "(max-width: 700px)"; // el mismo punto de corte que styles.css
  const HINT_SEEN_KEY = "tareator:web:hint-seen";

  // Muestra el diálogo de ayuda salvo que ya se haya cerrado alguna vez
  function showHintOnce() {
    const dialog = document.querySelector("#task-menu-hint");
    try {
      if (dialog.open || localStorage.getItem(HINT_SEEN_KEY) === "1") {
        return;
      }
    } catch {
      // sin localStorage: se muestra siempre
    }
    dialog.showModal();
  }

  // Al cerrar el diálogo se recuerda para no volver a mostrarlo
  function rememberHintSeen() {
    try {
      localStorage.setItem(HINT_SEEN_KEY, "1");
    } catch {
      // sin localStorage: se mostrará de nuevo la próxima vez
    }
  }

  function createTerminalController() {
    let state = loadState();
    let line = "";
    let pendingConfirmation = null;
    let io = null;
    let terminal = null;
    const taskMenu = document.querySelector("#task-menu");
    const taskMenuToggle = document.querySelector("#task-menu-toggle");
    let listShown = false;
    // en móvil los emojis vienen activados; en escritorio, se activan con el botón
    let marksVisible = window.matchMedia(MOBILE_QUERY).matches;
    taskMenuToggle.setAttribute("aria-expanded", String(marksVisible));

    // #task-menu solo se ve con la lista de tareas y el terminal arriba del todo: sus
    // botones están alineados con las líneas de la lista sin desplazar
    function updateTaskMenuScroll() {
      const scrolled = terminal.scrollPort_.screen_.scrollTop >= 1;
      taskMenu.classList.toggle("scrolled", scrolled);
    }

    function renderTaskMenu() {
      if (!taskMenu || !taskMenuToggle) {
        return;
      }

      taskMenu.replaceChildren();
      taskMenuToggle.disabled = !listShown;
      taskMenu.hidden = !listShown || !marksVisible;

      if (!listShown || !terminal) {
        return;
      }

      updateTaskMenuScroll();
      const port = terminal.scrollPort_;
      const rowHeight = port.characterSize.height;
      const characterWidth = port.characterSize.width;

      const screen = getComputedStyle(port.screen_);
      const fontSize = port.getFontSize() || 15;
      const textCenter = (inkBox("x", screen.fontFamily).center * fontSize) / 100;

      // taskList(state) empieza con [""] (1 línea vacía antes de la tarea 0)
      taskMenu.style.top = "0";
      taskMenu.style.left = `-${TASK_LEFT_COLUMNS * characterWidth}px`;
      taskMenu.style.marginTop = `${(LINES_BEFORE_TASKS + (activeFilter? 1 : 0)) * rowHeight}px`;
      taskMenu.style.font = `${fontSize}px/${rowHeight}px ${screen.fontFamily}`;
      taskMenu.style.setProperty("--terminal-bg", screen.backgroundColor);

      if (!marksVisible) {
        return;
      }

      for (const [index, { entry }] of displayedTasks(state).entries()) {
        const markLeft = TASK_LEFT_COLUMNS * characterWidth;

        const circle = document.createElement("button");
        const emoji = document.createElement("span");
        emoji.className = entry.status === "wip" ? "emoji-wip" : "emoji";
        emoji.textContent = EMOJI_MARKS[entry.status];

        const emojiPx = fontSize * EMOJI_EM * EMOJI_SCALE[entry.status];
        emoji.style.verticalAlign = `${textCenter - (inkBox(emoji.textContent, EMOJI_FONT).center * emojiPx) / 100}px`;

        circle.append("[ ", emoji, " ]");
        circle.type = "button";
        circle.className = "task-mark";
        circle.disabled = entry.status === "done";
        circle.setAttribute("aria-label", `Tarea ${index}: ${entry.text}`);
        circle.style.setProperty("--emoji-em", EMOJI_EM);
        Object.assign(circle.style, {
          top: `${index * rowHeight}px`,
          height: `${rowHeight}px`,
          left: `${markLeft}px`,
          marginLeft: "1ch !important",
          width: `${(MARK_COLUMNS + 1) * characterWidth}px`,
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

    function send(text) {
      if (io) {
        onPaste(text);
        const frame = document.querySelector("#terminal iframe");
        (frame?.contentDocument?.getElementById("tareator-input") ?? document.querySelector("#terminal")).focus({
          preventScroll: true,
        });
      }
    }

    function toggleTaskMenu() {
      if (!taskMenuToggle || taskMenuToggle.disabled) {
        return;
      }
      marksVisible = !marksVisible;
      taskMenuToggle.setAttribute("aria-expanded", String(marksVisible));
      renderTaskMenu();
      if (marksVisible) {
        showHintOnce();
      }
    }

    function selectTask(index, markDone = false) {
      send(`${markDone ? "" : "."}${index}\n`);
      return EMOJI_MARKS[markDone ? "done" : "wip"];
    }

    function clearTerminal() {
      // wipeContents también borra el historial (scrollback): cada salida sustituye a la
      // anterior y su primera línea queda arriba del todo
      terminal.wipeContents();
      io.print("\x1b[2J\x1b[H");
    }

    function columnsOf(rawText) {
      const text = rawText.replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;[^\x07]*\x07/g, "");
      const wideCharacters =
        text.match(/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g) || [];
      return text.length + wideCharacters.length;
    }

    // Ancho que necesita el texto mostrado (en columnas) y ancho fijado en el terminal
    // (null: el del contenedor). Si el texto no cabe en #terminal-viewport, el terminal se
    // ensancha y #terminal-viewport permite el scroll horizontal.
    let contentColumns = 0;
    let fixedColumns = null;

    function fitTerminalWidth() {
      const characterWidth = terminal.scrollPort_.characterSize.width;
      const viewportWidth = document.querySelector(".terminal-viewport").clientWidth;
      if (!characterWidth || !viewportWidth) {
        return;
      }
      // hterm reserva el ancho de la barra de scroll vertical al calcular sus columnas
      const scrollbarWidth = terminal.scrollPort_.currentScrollbarWidthPx || 0;
      const viewportColumns = Math.floor((viewportWidth - scrollbarWidth) / characterWidth);
      const columns = contentColumns > viewportColumns ? contentColumns : null;
      if (columns !== fixedColumns) {
        fixedColumns = columns;
        terminal.setWidth(columns);
      }
    }

    function ensureTerminalWidth(text) {
      contentColumns = Math.max(contentColumns, columnsOf(text) + 1);
      fitTerminalWidth();
    }

    function write(lines) {
      contentColumns = Math.max(0, ...lines.map((lineText) => columnsOf(lineText) + 1));
      fitTerminalWidth();
      clearTerminal();
      for (const lineText of lines) {
        io.println(lineText);
      }
      listShown = lines[TASKS_SCREEN] === true;
      renderTaskMenu();
    }

    function prompt() {
      const promptText = "qué toca hacer? ('h' muestra ayuda, Intro recarga)";
      ensureTerminalWidth(promptText);
      io.println(promptText);
      io.print(">> ");
    }

    function applyResult(result) {
      if (Array.isArray(result)) {
        write(result);
      } else if (result.pendingConfirmation) {
        pendingConfirmation = result.pendingConfirmation;
        write(result.pendingConfirmation.prompt.split("\n"));
      }
    }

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

    // Tabulador: completa el comando escrito hasta el prefijo común de las opciones y, si no hay
    // nada más que completar, lista las opciones debajo (como readline)
    function completeCommand() {
      const options = pendingConfirmation ? [] : COMMANDS.filter((command) => command.startsWith(line));
      if (!options.length) {
        return;
      }
      const completed = commonPrefix(options);
      if (completed.length > line.length) {
        ensureTerminalWidth(`>> ${completed}`);
        io.print(completed.slice(line.length));
        line = completed;
      } else if (options.length > 1) {
        const choices = options.join("  ");
        ensureTerminalWidth(choices);
        io.println("");
        io.println(choices);
        io.print(`>> ${line}`);
      }
    }
    function onKeystroke(value) {
      if (value === "\t") {
        completeCommand();
      } else if (value === "\r") {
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

    function onPaste(value) {
      for (const character of value.replace(/\r\n?/g, "\n")) {
        onKeystroke(character === "\n" ? "\r" : character === "\t" ? " " : character);
      }
    }

    function installClipboardHandlers(terminalContainer) {
      const observedDocuments = new WeakSet();
      const observedFrames = new WeakSet();
      const observedKeyboardDocuments = new WeakSet();

      function isTerminalEvent(event) {
        return (event.composedPath?.() || [event.target]).some((target) =>
          target === terminalContainer ||
          target.matches?.('x-screen, [role="textbox"]')
        );
      }

      // Teclado táctil. hterm solo enfoca x-screen (no editable: no hay teclado) y detiene el
      // textInput de su textarea de pegar. Se usa un textarea propio dentro del iframe: el texto
      // llega a hterm por el textInput que burbujea hasta el body. Nunca se escribe su value por
      // script: en Android eso reinicia la conexión con el teclado y lo oculta tras cada letra.
      function focusMobileTextarea(targetDocument) {
        if (!targetDocument.getElementById("tareator-input")) {
          // font-size: 16px evita el zoom de iOS al enfocar
          targetDocument.body.insertAdjacentHTML(
            "beforeend",
            `<textarea id="tareator-input" tabindex="-1" autocapitalize="off" autocomplete="off"
              autocorrect="off" spellcheck="false" style="position: fixed; left: 0; bottom: 0;
              width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; font-size: 16px"></textarea>`,
          );
        }
        targetDocument.getElementById("tareator-input").focus({ preventScroll: true });
      }

      function bindMobileKeyboard(targetDocument) {
        if (!targetDocument || observedKeyboardDocuments.has(targetDocument)) {
          return;
        }
        observedKeyboardDocuments.add(targetDocument);

        // "click" y no "pointerdown": hterm vuelve a enfocar x-screen en su mousedown (después de
        // pointerdown) y quitaría el foco al textarea; además iOS solo abre el teclado si focus()
        // se llama dentro de un click o touchend
        targetDocument.addEventListener("click", (event) => {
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

    function initialize(htermModule) {
      terminal = new htermModule.Terminal();
      const port = terminal.scrollPort_;
      const measureCharacterSize = port.measureCharacterSize.bind(port);
      port.measureCharacterSize = (weight) => {
        const size = measureCharacterSize(weight);
        size.height = (port.getFontSize() || 15) * ROW_HEIGHT_EM;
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
      // Tras imprimir cada carácter, hterm mueve la selección del documento a su cursor (caret de
      // accesibilidad). En Android el teclado depende de que la selección esté en un campo editable,
      // así que se ocultaba tras la primera letra. Mientras se escribe en #tareator-input no se toca.
      const screenPrototype = Object.getPrototypeOf(terminal.screen_);
      const syncSelectionCaret = screenPrototype.syncSelectionCaret;
      screenPrototype.syncSelectionCaret = function (selection) {
        if (terminal.document_.activeElement?.id !== "tareator-input") {
          syncSelectionCaret.call(this, selection);
        }
      };
      // Cada línea es una sola fila: sin ajuste automático hterm nunca la parte en varias
      // (ni marca filas con line-overflow); si no cabe, el terminal se ensancha (fitTerminalWidth)
      terminal.setWraparound(false);
      terminal.scrollPort_.screen_.addEventListener("scroll", updateTaskMenuScroll);
      // al terminar el diseño inicial y al cambiar de tamaño, se vuelve a ajustar el ancho
      terminal.scrollPort_.subscribe("resize", fitTerminalWidth);
      terminal.setCursorColor("rgba(0, 255, 65, 0.5)");
      terminal.installKeyboard();
      // hterm 2.0.2 define Tab con sh(), que escribe e.shiftKey (solo lectura en Chrome): lanza un
      // error y la tecla nunca llega a la app. Se sustituye por el carácter \t
      terminal.keyboard.keyMap.keyDefs[9].normal = "\t";
      // hterm codifica lo tecleado en UTF-8 (una letra como "á" llega como 2 caracteres) y
      // onKeystroke solo acepta de uno en uno: las tildes y la ñ se descartaban
      terminal.keyboard.characterEncoding = "raw";
      installClipboardHandlers(terminalContainer);
      io = terminal.io.push();
      io.onVTKeystroke = onKeystroke;
      io.sendString = onPaste;
      document.querySelector("#paste-button").disabled = false;
      write(taskList(state));
      prompt();
    }

    function importFile(file) {
      if (!file) {
        return;
      }
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        try {
          const parse = /\.(md|markdown)$/i.test(file.name || "") ? parseMarkdownTasks : parseTodoTxt;
          const imported = parse(String(reader.result));
          const headings = state.entries.filter((entry) => entry.type === "project");
          const newHeadings = imported.filter(
            (entry) => entry.type === "project" && !headings.some((known) => known.text === entry.text),
          );
          state.entries = [
            ...headings,
            ...newHeadings,
            ...imported.filter((entry) => entry.type === "task"),
          ];
          activeFilter = "";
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
      activeFilter: () => activeFilter,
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
  document.querySelector("#task-menu-hint").addEventListener("close", rememberHintSeen);
  if (window.matchMedia(MOBILE_QUERY).matches) {
    showHintOnce();
  }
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
    require(["hterm/terminal", "hterm/text_attributes", "hterm/vt"], (htermTerminal, textAttributes, vt) => {
      enableHyperlinks(textAttributes, vt, (uri) => {
        if (uri.startsWith(LINK_PREFIX)) {
          const tag = decodeURIComponent(uri.slice(LINK_PREFIX.length));
          controller.send(`/filtro ${controller.activeFilter() === tag ? "" : tag}\n`);
        }
      });
      controller.initialize(htermTerminal);
    }, (error) => {
      const terminal = document.querySelector("#terminal");
      terminal.textContent =
        "No se pudo cargar hterm. Comprueba la conexión y recarga la página.";
      console.error("No se pudo cargar hterm", error);
    });
  });
}());
