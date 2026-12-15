"""Comandos de timetracker (`/registro`, `/commit`, `/intervalos`, `/clear`, `/deshacer`) y autocompletado."""

import csv
from os import system
from .timetracker import edit_commit
from .tasks import bold, red, green

commands_list = ["/registro", "/commit", "/intervalos", "/clear", "/deshacer"]

def timetracker_commands(publisher_function):
    """Devuelve el texto de ayuda de los comandos de timetracker.

    Args:
        publisher_function: nombre de la función que publica las tareas (se muestra
            en la descripción de `/commit`).
    """
    return f"""
{bold('/registro')}                   imprime las acciones registradas desde el último commit
{bold('/commit')}                     revisa y publica las últimas tareas con {publisher_function}
{bold('/intervalos')}                 edita los intervalos por defecto de tu jornada laboral
{bold('/clear')}                      elimina de la lista las tareas completadas
{bold('/deshacer')}                   elimina la última acción del registro de acciones"""

def parse_commands(opt, now, t, register_file, publisher_function):
    """Ejecuta el comando `opt` (uno de `commands_list`).

    Args:
        opt: comando escrito, por ejemplo `/commit`.
        now: momento actual.
        t: objeto `Tasks` (lo usa `/clear`).
        register_file: ruta del registro de acciones.
        publisher_function: nombre de la función publicadora para `/commit`.
    """
    if opt=="/commit":
        edit_commit( now, register_file, publisher_function )
    elif opt=="/intervalos":
        system( "editor intervals.template" ) #tip: editor can be set with `$ sudo update-alternatives --config editor` or `export EDITOR="vim"` in .bashrc
    elif opt=="/registro":
        print_register( register_file )
    elif opt=="/clear":
        clear_dones(t)
    elif opt=="/deshacer":
        undo( register_file )

def print_register(register_file):
    """Imprime, de la más antigua a la más reciente, las acciones registradas desde el último commit.

    Se omiten las marcas `--open tareator--` y `--close tareator--`. La lectura se
    detiene al encontrar `--committed until here--`.

    Args:
        register_file: ruta del CSV con el registro de acciones.
    """
    printable = []
    with open(register_file, newline='') as f:
        reader = csv.reader(f)
        lines = list( reader )
        for line in reversed( lines ): # reading from most recent lines
            if not line[1]=="--committed until here--": # read until "--committed--" line found:
                if not line[1]=="--open tareator--" and not line[1]=="--close tareator--":
                    printable.append(f"{line[0]},{line[1]}")
            else:
                break
    for p in reversed(printable): # printing in chronological order (from oldest to newest)
        print(p)

def clear_dones(t):
    """Elimina de `t.tasks_file` las tareas completadas (`x ...` y `- [x] ...`) y recarga la lista.

    Args:
        t: objeto `Tasks` cuyo fichero se limpia.
    """
    with open(t.tasks_file, encoding='utf-8') as readf:
        lines = readf.readlines()

    with open(t.tasks_file, 'w', encoding='utf-8', newline='') as writef:
        for line in lines:
            stripped = line.strip()
            if not (stripped.startswith('x ') or stripped.startswith('- [x]')):
                writef.write(line)
    t.read_tasks_file()
    print(f"{green('[+]')} has limpiado las tareas completadas")

def undo(register_file):
    """Elimina la última línea del registro de acciones, previa confirmación.

    Args:
        register_file: ruta del CSV con el registro de acciones.
    """
    with open(register_file) as f:
        lines = f.readlines()
    confirmation = input(f"última acción:\n{lines[-1]}eliminar esta acción? [S/n]").lower()
    if confirmation.startswith('s') or confirmation.startswith('y') or confirmation=="":
        with open(register_file,"w") as f:
            f.write("".join(lines[:-1]))
        print(f"{green('[+]')} has eliminado la última acción")
    else:
        print(f"{red('[-]')} no eliminada")

def complete_commands(commands_list):
    """Lee una línea con `readline`, completando los comandos con el tabulador.

    Args:
        commands_list: comandos que se ofrecen al completar.

    Returns:
        El texto escrito por la persona usuaria.
    """
    import readline
    def completer(text, i):
        """Función de completado de `readline`: devuelve el i-ésimo comando que empieza por `text`."""
        command = [c for c in commands_list if c.startswith(text)]
        try:
            return command[i]
        except IndexError:
            return None
    readline.set_completer(completer)
    readline.parse_and_bind("tab: complete")
    readline.set_completer_delims('') # so '/' inside commands works correctly
    opt = input(">> ")
    return opt
