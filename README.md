Esta herramienta ayuda a gestionar una lista de tareas típica, como por ejemplo este mismo README.

[![](360282.cast.svg)](https://asciinema.org/a/360282)

Pretende ser:
- Sencilla de usar
- Fácil de modificar
- Modular y extensible

Se ha orientado a que, de su uso cotidiano, se extraigan los datos necesarios para completar automáticamente las entradas de un [time-tracker](https://en.wikipedia.org/wiki/Time-tracking_software).
Además, produce un fichero CSV en el que se registra cuándo se ha realizado cada acción. Sobre él se podrán hacer análisis posteriores con otras herramientas.

Se hace una explicación un poco más desarrollada en [este post](https://jartigag.github.io/blog/tareator).

# tareator

## v1.0

<details>

- [x] Elegir nombre

### Funcionalidades básicas
- [x] Añadir tareas como pendientes
- [x] Marcar tareas como completadas
- [x] Marcar una tarea como "en progreso"

### Registro temporal
- [x] Generar `register.csv`
- [x] Añadir acciones (no tareas) que van directamente a `register.csv`

### Publicación en time-tracker
- [x] Generar `commit.tmp`
- [x] #alias para proyectos (shptime asocia el ID de cada uno)
- [x] Editar `intervals.template`
- [x] Redondear con bloques de 15 mins

### Funcionalidades extra
- [x] Deshacer última acción
- [x] Subtareas
</details>

## v2.0

<details>

### Funcionalidades ocultas
- [x] Registrar "--{open,close} tareator--"
- [x] e (abrir `tareas.md` en editor)
- [x] r (abrir `register.csv` en editor)
- [x] --silent flag

### Visualización
- [x] Demo mínima con cal-heatmap

![](visualization/screenshot.png)

</details>

## v3.0

<details>

![](https://github.com/todotxt/todo.txt/raw/master/description.svg)

### Soporte formato todo.txt
- [x] Convertir tareas (empiezan por `- [`) a todotxt y viceversa: [`md2todotxt`](md2todotxt)
  - [x] Manejar [subtareas: se ignoran](https://github.com/todotxt/todo.txt-cli/issues/390).
```todotxt
x 2026-12-11 trabajar con ambos formatos, prefiriendo todotxt +v3.1
sustituir /clear por /archivar completadas en done.txt +v3.2
? commitear done.txt al cerrar tareator +v3.2
x 2026-12-12 incluir tests
```

</details>

## Versión web

[![](tweb.png)](https://jartigag.github.io/tareator)

<details>

```todotxt
animaciones css para calls to action en task-buttons-toggle y después en task-mark.emoji-wip
mover hint1 a una speech-bubble sobre task-buttons-toggle revelada al pulsarlo
```

La interfaz estática está en [`web/index.html`](web/index.html) y usa
[hterm](https://github.com/chromium/hterm) para reproducir la terminal en el
navegador. Abre ese archivo con un servidor HTTP local:

```bash
python -m http.server -d web/
```

Después abre la dirección local que muestra el servidor. Las tareas se
conservan en `localStorage` y se pueden importar/exportar como archivos
`.todotxt`.

Las pruebas de integración de la interfaz web se ejecutan con Node.js:

```bash
node --test tests/test_web_integration.js
```

</details>

Hay una versión web funcionando en [https://jartigag.github.io/tareator/](https://jartigag.github.io/tareator/)

## Tests

```bash
python3 -m unittest discover -s tests          # CLI (Python)
node --test tests/test_web_integration.js     # versión web (Node.js)
```

Para medir la cobertura:

```bash
python3 -m coverage run --source=tareator -m unittest discover -s tests && python3 -m coverage report -m
node --test --experimental-test-coverage tests/test_web_integration.js
```

