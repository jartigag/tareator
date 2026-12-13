(function () {
  "use strict";

  const STORAGE_KEY = "tareator:web:v1";
  const MARKS = {
    done: "[x]",
    wip: "[/]",
    "to-do": "[ ]",
  };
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
    if (entry.status === "done") {
      return `x ${entry.doneDate || timestampFor(new Date()).slice(0, 10)} ${entry.text}`;
    }
    if (entry.status === "wip") {
      return `[/] ${entry.text}`;
    }
    return entry.text;
  }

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

  function taskList(state) {
    const tasks = displayedTasks(state);
    const lines = ["", "[[ TAREATOR: lista web ]]", ""];

    for (const [index, { entry }] of tasks.entries()) {
      lines.push(`${index}.${MARKS[entry.status]} ${entry.text}`);
    }

    lines.push("");
    return lines;
  }

  function helpText() {
    return [
      'la herramienta "tareator" responde interactivamente a lo que escribas. por ejemplo:',
      "",
      'lo que acabo de hacer       añade "lo que acabo de hacer" al registro de acciones',
      "",
      '*una tarea pendiente        añade "una tarea pendiente" a la lista de tareas',
      "1                           marca la tarea pendiente 1 como hecha",
      ".5                          marca la tarea 5 como en progreso (si había otra en progreso, esa vuelve a pendiente)",
      "",
      "escribe 'hh' para mostrar la ayuda más detallada.",
    ];
  }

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

  function timeOfDay(now = new Date()) {
    return now.toTimeString().slice(0, 8);
  }

  function registerAction(state, action, now) {
    state.register.push({ timestamp: timestampFor(now), action: `[+] ${action}` });
    return [
      ...taskList(state),
      `[+] has registrado '${action}' a las ${timeOfDay(now)}`,
    ];
  }

  function commandResult(state, input, now) {
    const command = input;
    if (!command) {
      return taskList(state);
    }
    if (command === "h") {
      return [
        ...taskList(state),
        "qué estás haciendo?",
        "('h' para mostrar la ayuda",
        "Intro para recargar)",
        ">> h",
        ...helpText(),
      ];
    }
    if (command === "hh") {
      return [
        ...taskList(state),
        "qué estás haciendo?",
        "('h' para mostrar la ayuda",
        "Intro para recargar)",
        ">> hh",
        ...detailedHelpText(),
      ];
    }
    if (command.startsWith("*")) {
      if (!command.slice(1).trim()) {
        return taskList(state);
      }
      state.entries.push({
        type: "task",
        text: command.slice(1).trim(),
        status: "to-do",
      });
      return taskList(state);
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
      return state.register.length
        ? state.register.map((row) => `${row.timestamp},${row.action}`)
        : [];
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

    return {
      pendingConfirmation: {
        prompt: `registrar acción '${command}'? [S/n]`,
        confirm: () => registerAction(state, command, now),
        reject: ["[-] no añadido"],
      },
    };
  }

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

  function lockTerminalRowHeight(targetDocument) {
    if (!targetDocument || targetDocument.getElementById("hterm-fixed-row-style")) {
      return;
    }

    const style = targetDocument.createElement("style");
    style.id = "hterm-fixed-row-style";
    style.textContent = `
      x-row {
        display: block !important;
        height: var(--hterm-row-height, 1.2em) !important;
        min-height: var(--hterm-row-height, 1.2em) !important;
        max-height: var(--hterm-row-height, 1.2em) !important;
        line-height: var(--hterm-row-height, 1.2em) !important;
        overflow: hidden !important;
      }
      x-row span {
        line-height: inherit !important;
        vertical-align: top !important;
      }
    `;
    (targetDocument.head || targetDocument.documentElement).appendChild(style);
  }


  function createTerminalController() {
    let state = loadState();
    let line = "";
    let pendingConfirmation = null;
    let io = null;
    let terminal = null;
    let taskMenuOpen = false;
    const taskMenu = document.querySelector("#task-menu");
    const taskMenuToggle = document.querySelector("#task-menu-toggle");

    function syncRowHeight(rowHeight) {
      const docs = [
        document,
        ...Array.from(document.querySelectorAll("#terminal iframe"))
          .map((f) => f.contentDocument)
          .filter(Boolean),
      ];

      for (const doc of docs) {
        lockTerminalRowHeight(doc);
        doc.documentElement.style.setProperty("--hterm-row-height", `${rowHeight}px`);
      }
    }

    function renderTaskMenu(lines) {
      if (!lines.includes("[[ TAREATOR: lista web ]]")) {
        taskMenuOpen = false;
        taskMenu.hidden = true;
        taskMenuToggle.disabled = true;
        taskMenuToggle.setAttribute("aria-expanded", "false");
        return;
      }

      const tasks = displayedTasks(state);
      const characterSize = terminal.characterSize || {};
      const fontSize = Number.parseFloat(
        getComputedStyle(document.querySelector("#terminal")).fontSize,
      ) || 15;
      const rowHeight = Number(characterSize.height) || fontSize * 1.2;
      syncRowHeight(rowHeight);
      const characterWidth = Number(characterSize.width) || fontSize * 0.6;
      const prefixColumns = String(Math.max(tasks.length - 1, 0)).length + 4;
      const taskRowsStart = 3;

      taskMenu.style.top = "0";
      taskMenu.style.marginTop = `${taskRowsStart * rowHeight}px`;
      taskMenu.style.width = `${prefixColumns * characterWidth}px`;
      taskMenu.style.height = `${tasks.length * rowHeight}px`;
      taskMenu.replaceChildren();

      for (const [index, { entry }] of tasks.entries()) {
        if (entry.status === "done") {
          continue;
        }

        const label = document.createElement("label");
        label.style.top = `${index * rowHeight}px`;
        label.style.height = `${rowHeight}px`;

        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "task-menu-selection";
        radio.value = String(index);
        radio.checked = entry.status === "wip";
        radio.style.colorScheme = "light";
        radio.setAttribute("aria-label", `Tarea ${index}: ${entry.text}`);
        radio.addEventListener("change", () => selectTask(index));
        radio.addEventListener("click", () => {
          if (entry.status === "wip") {
            selectTask(index, true);
          }
        });

        label.append(radio);
        taskMenu.append(label);
      }

      taskMenuToggle.disabled = false;
      taskMenu.hidden = !taskMenuOpen;
    }
    function selectTask(index, markDone=false) {
      if (!io) {
        return;
      }

      onPaste(`${markDone ? "" : "."}${index}\n`);
      document.querySelector("#terminal").focus({ preventScroll: true });
    }

    function clearTerminal() {
      io.print("\x1b[2J\x1b[H");
    }

    function ensureTerminalWidth(text) {
      const wideCharacters =
        text.match(/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff00-\uff60\uffe0-\uffe6]/g) || [];
      const requiredWidth = text.length + wideCharacters.length + 1;
      if (requiredWidth > terminal.screenSize.width) {
        terminal.setWidth(requiredWidth);
      }
    }

    function write(lines) {
      for (const lineText of lines) {
        ensureTerminalWidth(lineText);
      }
      clearTerminal();
      for (const lineText of lines) {
        io.println(lineText);
      }
      renderTaskMenu(lines);
    }

    function prompt() {
      const promptText = "qué estás haciendo?\r\n('h' para mostrar la ayuda,\r\nIntro para recargar)";
      ensureTerminalWidth(promptText);
      io.println(promptText);
      ensureTerminalWidth(">> ");
      io.print(">> ");
    }

    function applyResult(result) {
      if (Array.isArray(result)) {
        write(result);
      } else if (result.pendingConfirmation) {
        pendingConfirmation = result.pendingConfirmation;
        write([result.pendingConfirmation.prompt]);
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

    function toggleTaskMenu() {
      if (taskMenuToggle.disabled) {
        return;
      }
      taskMenuOpen = !taskMenuOpen;
      taskMenu.hidden = !taskMenuOpen;
      taskMenuToggle.setAttribute("aria-expanded", String(taskMenuOpen));
    }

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

    function onPaste(value) {
      for (const character of value.replace(/\r\n?/g, "\n")) {
        onKeystroke(character === "\n" ? "\r" : character);
      }
    }
function installClipboardHandlers(terminalContainer) {
  const observedDocuments = new WeakSet();
  const observedDocumentObservers = new WeakSet();
  const observedFrames = new WeakSet();
  const observedKeyboardDocuments = new WeakSet();

  function isTerminalEvent(event) {
    return (event.composedPath?.() || [event.target]).some((target) =>
      target === terminalContainer ||
      target.matches?.('x-screen, [role="textbox"]')
    );
  }

  function focusMobileTextarea(targetDocument) {
    const screen = targetDocument.querySelector('x-screen[role="textbox"]');
    const textarea = screen?.querySelector("textarea");
    if (!textarea) {
      return;
    }
    if (textarea.tabIndex < 0) {
      textarea.tabIndex = 0;
    }
    if (targetDocument.activeElement !== textarea) {
      textarea.focus({ preventScroll: true });
    }
  }

  function bindMobileKeyboard(targetDocument) {
    if (!targetDocument || observedKeyboardDocuments.has(targetDocument)) {
      return;
    }
    observedKeyboardDocuments.add(targetDocument);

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
    lockTerminalRowHeight(targetDocument);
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

    if (
      targetDocument.documentElement &&
      !observedDocumentObservers.has(targetDocument)
    ) {
      observedDocumentObservers.add(targetDocument);
      const observer = new MutationObserver(() => {
        positionTextboxAndCursor(targetDocument);
      });
      observer.observe(targetDocument.documentElement, {
        childList: true,
        subtree: true,
      });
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

  function positionTextboxAndCursor(targetDocument) {
    const textbox = targetDocument.querySelector('[role="textbox"] div');
    const cursor  = targetDocument.querySelector(".cursor-node");
    if ( (cursor) && (!cursor.style.transform.includes("translate(10px, 10px)")) ) {
        cursor.style.transform = `${cursor.style.transform || ""} translate(10px, 10px)`.trim();
    }
    if ( (textbox) && (!textbox.style.transform.includes("translate(10px, 10px)")) ) {
      textbox.style.transform = `${textbox.style.transform || ""} translate(10px, 10px)`.trim();
    }
  }

    function initialize(htermModule) {
      terminal = new htermModule.Terminal();
      const terminalContainer = document.querySelector("#terminal");
      terminalContainer.replaceChildren();
      terminal.decorate(terminalContainer);
      terminal.setCursorColor("rgba(0, 255, 65, 0.5)");
      positionTextboxAndCursor(document);
      terminal.installKeyboard();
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
          return;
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
