"""Lista de tareas: lectura y escritura de ficheros todo.txt y Markdown, y marcas de estado."""

from datetime import date, datetime
from os import path

def bold(text):
    """Devuelve `text` en negrita (secuencias ANSI)."""
    return f"\033[1m{text}\033[0m"

def red(text):
    """Devuelve `text` en rojo y negrita (secuencias ANSI)."""
    return f"\033[1;31m{text}\033[0m"

def green(text):
    """Devuelve `text` en verde y negrita (secuencias ANSI)."""
    return f"\033[1;32m{text}\033[0m"

def todotxt_sort(lines, key=None):
    """Sort raw todo.txt lines case-insensitively, like the CLI's ``sort -f -k2``."""
    def sort_key(line):
        """Clave de ordenación: el texto de la línea sin saltos de línea y sin distinguir mayúsculas."""
        text = line if key is None else key(line)
        return text.rstrip('\r\n').casefold()

    return sorted(lines, key=sort_key)

basic_taskscommands = f"""
{bold('lo que acabo de hacer')}       añade "lo que acabo de hacer" al registro de acciones

{bold('*una tarea pendiente')}        añade "una tarea pendiente" a la lista de tareas
{bold('1')}                           marca la tarea pendiente 1 como hecha
{bold('.5')}                          marca la tarea 5 como en progreso (si había otra en progreso, esa vuelve a pendiente)"""

advanced_taskscommands = f"""
{bold('+proyecto')}                   etiqueta una tarea con un proyecto
{bold('@contexto')}                   etiqueta una tarea con un contexto"""

class Tasks:
    """Lista de tareas almacenada en un fichero todo.txt (o Markdown si termina en `.md`).

    Attributes:
        tasks_file: ruta del fichero de tareas.
        markdown_mode: `True` si el fichero es Markdown (solo cuentan las líneas `- [ ]`).
        marks: marcas de estado (`done`, `wip`, `to-do`) que se imprimen junto a cada tarea.
        tasks: tareas leídas, en el orden del fichero; cada una es un diccionario
            con las claves `task` y `status`.
        task_line_indexes: línea del fichero en la que está cada tarea de `tasks`.
        displayed_task_indexes: índices de `tasks` en el orden en que se muestran
            (ordenados como `sort -f`); el número que ve la persona usuaria es la
            posición en esta lista.
    """
    def __init__(self, tasks_file, marks):
        """Crea la lista y lee el fichero (imprimiéndola).

        Args:
            tasks_file: ruta del fichero de tareas.
            marks: marcas de estado de las tareas.
        """
        self.tasks_file = tasks_file
        self.markdown_mode = path.splitext(tasks_file)[1].lower() == '.md'
        self.marks = marks
        self.tasks = []
        self.task_line_indexes = []
        self.displayed_task_indexes = []
        self.read_tasks_file()

    def read_tasks_file(self):
        """Lee `tasks_file`, actualiza `tasks` e imprime la lista numerada.

        Se ignoran las líneas vacías y las que empiezan por `#`. Reconoce `x [fecha]
        texto` (completada), `[/] texto` (en progreso) y los formatos Markdown
        `- [x]`, `- [/]` y `- [ ]`; cualquier otra línea es una tarea pendiente.
        """
        self.tasks.clear()
        self.task_line_indexes = []
        self.displayed_task_indexes = []
        indexed_lines = []
        print()
        print(f"{bold('[[ TAREATOR: lista {} ]]')}\n".format(path.basename(self.tasks_file)))
        with open(self.tasks_file, encoding='utf-8-sig') as f:
            for line_index, line in enumerate(f.read().splitlines()):
                line = line.strip()
                if not line or line.startswith('#'):
                    continue
                if self.markdown_mode and not line.startswith('- ['):
                    continue

                if line == '[/]' or line.startswith('[/] '):
                    status = 'wip'
                    task = line[4:].strip()
                elif line.startswith('x '):
                    status = 'done'
                    task = line[2:].strip()
                    if len(task) >= 10:
                        try:
                            datetime.strptime(task[:10], '%Y-%m-%d')
                        except ValueError:
                            pass
                        else:
                            if task[10:11].isspace():
                                task = task[11:].strip()
                elif line.startswith('- [x]'):
                    status = 'done'
                    task = line[5:].strip()
                elif line.startswith('- [/]'):
                    status = 'wip'
                    task = line[5:].strip()
                elif line.startswith('- [ ]'):
                    status = 'to-do'
                    task = line[5:].strip()
                else:
                    status = 'to-do'
                    task = line

                self.tasks.append({'task': task, 'status': status})
                task_index = len(self.tasks) - 1
                self.task_line_indexes.append(line_index)
                indexed_lines.append((task_index, line))

        self.displayed_task_indexes = [
            task_index
            for task_index, _ in todotxt_sort(indexed_lines, key=lambda item: item[1])
        ]
        for displayed_index, task_index in enumerate(self.displayed_task_indexes):
            task = self.tasks[task_index]
            print(f"{displayed_index}.{self.marks[task['status']]} {task['task']}")
        print()

    def write_tasks_file(self, new_task = {'task': '', 'status': ''}):
        """Escribe en `tasks_file` el estado actual de `tasks` y, opcionalmente, una tarea nueva.

        Solo se reescriben las líneas que contienen tareas; el resto del fichero se
        conserva. En Markdown se mantiene la sangría.

        Args:
            new_task: tarea que se añade al final del fichero (si su `task` no está vacío).
        """
        with open(self.tasks_file, encoding='utf-8') as inf:
            lines = inf.readlines()

        for task_index, line_index in enumerate(self.task_line_indexes):
            if task_index >= len(self.tasks):
                break

            task = self.tasks[task_index]
            if self.markdown_mode:
                status_mark = {'done': 'x', 'wip': '/', 'to-do': ' '}[task['status']]
                original_line = lines[line_index]
                indentation = original_line[:len(original_line) - len(original_line.lstrip())]
                replacement = f"{indentation}- [{status_mark}] {task['task']}"
            else:
                if task['status'] == 'done':
                    replacement = f"x {date.today().isoformat()} {task['task']}"
                elif task['status'] == 'wip':
                    replacement = f"[/] {task['task']}"
                else:
                    replacement = task['task']
            lines[line_index] = replacement + '\n'

        if new_task['task']:
            if self.markdown_mode:
                if lines and not lines[-1].endswith('\n'):
                    lines[-1] += '\n'
                lines.append(f"- [ ] {new_task['task']}\n")
            else:
                lines.append(new_task['task'] + '\n')

        with open(self.tasks_file, 'w', encoding='utf-8', newline='') as outf:
            outf.writelines(lines)

    def add_task(self, task):
        """Añade una tarea pendiente al final del fichero y recarga la lista.

        Args:
            task: texto de la tarea.
        """
        new_task = {'task': task, 'status': "to-do"}
        self.write_tasks_file(new_task)
        self.read_tasks_file()

    def mark_as_done(self, i, dtime):
        """Marca como completada la tarea que se muestra con el número `i`.

        Args:
            i: número de la tarea tal y como se muestra.
            dtime: momento en que se marca (para el mensaje).

        Returns:
            `"[x] <tarea>"` para el registro de acciones, o `False` si ya estaba completada.
        """
        task = self.tasks[self.displayed_task_indexes[i]]
        if task['status'] != "done":
            task['status'] = "done"
            self.write_tasks_file()
            self.read_tasks_file()
            print(f"{green('[x]')} has marcado '{task['task'].strip()}' como hecha a las { dtime.time().isoformat() }")
            return f"[x] {task['task'].strip()}"
        else:
            print(f"{red('[!]')} '{task['task'].strip()}' ya está marcada como hecha")
            return False

    def mark_as_wip(self, i, dtime):
        """Marca como en progreso la tarea que se muestra con el número `i`.

        Solo puede haber una tarea en progreso: si había otra, vuelve a pendiente. Si la
        tarea ya estaba en progreso se avisa, pero se registra la acción igualmente.

        Args:
            i: número de la tarea tal y como se muestra.
            dtime: momento en que se marca (para el mensaje).

        Returns:
            `"[/] <tarea>"` para el registro de acciones, o `False` si ya estaba completada.
        """
        task = self.tasks[self.displayed_task_indexes[i]]
        if task['status']=="to-do":
            for j,t in enumerate(self.tasks):
                if self.tasks[j]['status']=="wip":
                    self.tasks[j]['status'] = "to-do" # only one "wip" task at a time
            task['status'] = "wip"
            self.write_tasks_file()
            self.read_tasks_file()
            print(f"{green('[/]')} has marcado '{task['task'].strip()}' como en progreso a las { dtime.time().isoformat() }")
            return f"[/] {task['task'].strip()}"
        elif task['status']=="wip":
            print(f"[!] aunque '{task['task'].strip()}' ya estaba marcada como en progreso, se registrará esta acción con la hora actual")
            print(f"{green('[/]')} has marcado '{task['task'].strip()}' como en progreso a las { dtime.time().isoformat() }")
            return f"[/] {task['task'].strip()}"
        elif task['status']=="done":
            print(f"{red('[!]')} '{task['task'].strip()}' ya está marcada como hecha")
            return False

    def add_tasks_title(self, title):
        """Añade un encabezado Markdown (`## título`) al final del fichero y recarga la lista.

        Args:
            title: texto del encabezado.
        """
        with open(self.tasks_file, 'a') as f:
            f.write(f"\n## {title}\n")
        self.read_tasks_file()
