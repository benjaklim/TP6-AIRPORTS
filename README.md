# ✈️ AeroGeo API - Sistema de Información de Aeropuertos (NoSQL)

Este proyecto consiste en un sistema completo de gestión, localización y análisis de popularidad de aeropuertos de todo el mundo. Integra múltiples tecnologías de bases de datos **NoSQL** (MongoDB y Redis) en una arquitectura distribuida y orquestada con **Docker Compose**, con un backend desarrollado en **Node.js/Express** y una interfaz interactiva de visualización geoespacial con **Leaflet.js** que ofrece una experiencia de usuario moderna y estilizada.

---

## 🛠️ Tecnologías del Proyecto

El sistema está estructurado mediante servicios orquestados en contenedores de Docker:

1. **MongoDB (Base de Datos Principal)**:
   - Almacena de manera persistente los documentos de los aeropuertos (`airports collection`).
   - Administrado a través de **Mongoose** en el backend.
2. **Redis GEO (Geolocalización)**:
   - Instancia de Redis dedicada exclusivamente a la indexación geoespacial en el puerto estándar `6379`.
   - Permite responder de manera ultra rápida a consultas de cercanía a través de comandos como `GEOADD` y `GEORADIUS` (`geoRadius` en el cliente de Node.js).
3. **Redis Popularidad (Ranking)**:
   - Instancia independiente de Redis que corre en el puerto `6380` (interno `6379`).
   - Utiliza una estructura de conjunto ordenado (**Sorted Set** o **ZSET**) con la clave `airport_popularity` para almacenar y ordenar en tiempo real los aeropuertos según el número de visitas.
   - Implementa **expiración automática (TTL) de 1 día** (`86400` segundos) que se renueva ante cada acceso.
4. **Backend API REST**:
   - API construida sobre **Express.js** y conectada a MongoDB y a ambas instancias de Redis.
   - Incorpora lógica para carga inicial automatizada y control de duplicados.
5. **Frontend Interactivo**:
   - Aplicación de página única (SPA) implementada en HTML5, CSS3 personalizado (diseño *dark minimalista* y glassmorphism) y JavaScript nativo.
   - Utiliza **Leaflet.js** y **Leaflet.markercluster** para visualización fluida de miles de marcadores mediante agrupación inteligente.

---

## 📐 Arquitectura y Estructura de Datos

### MongoDB: Modelo `Airport`
El esquema persistido en MongoDB define la estructura documental de cada aeropuerto:
* `iata_code`: String único, requerido, indexado, normalizado a mayúsculas.
* `name`: String, nombre oficial del aeropuerto.
* `city`: String, ciudad del aeropuerto (por defecto "Desconocido").
* `country`: String, país del aeropuerto (por defecto "Desconocido").
* `lat`: Number, latitud.
* `lng`: Number, longitud.
* `timestamps`: Registro automático de fechas de creación y modificación (`createdAt` / `updatedAt`).

### Redis GEO
Cada aeropuerto es indexado con su coordenada geográfica:
* **Comando lógico:** `GEOADD airports-geo <lng> <lat> <IATA>`
* **Clave de Redis:** `airports-geo`

### Redis Popularidad
Mapea la cantidad de visualizaciones de cada aeropuerto:
* **Comando lógico de incremento:** `ZINCRBY airport_popularity 1 <IATA>`
* **Comando lógico de lectura (Top 10):** `ZREVRANGE airport_popularity 0 9 WITHSCORES`
* **Expiración de clave:** `EXPIRE airport_popularity 86400`

---

## 🚚 Carga Inicial de Datos (Seed)

El sistema automatiza la importación de datos en su primer arranque en el archivo [index.js](file:///c:/Users/HP/Desktop/AirportsNSQL/api-aeropuertos/backend/src/index.js):
1. Al iniciarse, el backend realiza un conteo de documentos en MongoDB.
2. Si la colección de aeropuertos está vacía, lee el archivo [airports.json](file:///c:/Users/HP/Desktop/AirportsNSQL/api-aeropuertos/backend/airports.json) provisto en la carpeta del backend.
3. Filtra cualquier código IATA duplicado en el archivo fuente para mantener la integridad de los datos.
4. Realiza una inserción masiva en MongoDB (`insertMany`) con los registros únicos.
5. Indexa secuencialmente todas las posiciones en Redis GEO bajo la clave `airports-geo`, realizando el envío de comandos en lotes de 1000 elementos para maximizar la velocidad y eficiencia en el arranque del servicio.

---

## 🚦 Endpoints de la API REST

La API REST del Backend escucha por defecto en el puerto `3000` y expone las siguientes rutas:

### 1. CRUD de Aeropuertos

* **`POST /airports`**
  - **Descripción**: Crea un nuevo aeropuerto en el sistema.
  - **Acción**: Lo guarda de forma persistente en MongoDB y lo indexa geográficamente en Redis GEO.
  - **Payload de entrada (JSON)**:
    ```json
    {
      "iata_code": "EZE",
      "name": "Aeropuerto Internacional Ministro Pistarini",
      "city": "Ezeiza",
      "country": "Argentina",
      "lat": -34.8222,
      "lng": -58.5358
    }
    ```
  - **Respuesta (201 Created)**: El objeto del aeropuerto creado con sus IDs e índices.

* **`GET /airports`**
  - **Descripción**: Devuelve la lista completa de todos los aeropuertos guardados en MongoDB.

* **`GET /airports/{iata_code}`**
  - **Descripción**: Devuelve la información detallada de un aeropuerto específico mediante su código IATA (por ejemplo `/airports/EZE`).
  - **Acción**:
    - Recupera la información de MongoDB.
    - Suma **+1** a las visitas de ese aeropuerto en Redis Popularidad (`ZINCRBY`).
    - Establece/Renueva la expiración de la clave de popularidad a 1 día (`EXPIRE`).
  - **Respuesta (200 OK)**: Objeto con los datos del aeropuerto.

* **`PUT /airports/{iata_code}`**
  - **Descripción**: Modifica los datos de un aeropuerto existente.
  - **Acción**: Actualiza los registros en MongoDB. Si se modifican la latitud o longitud, actualiza automáticamente su ubicación indexada en Redis GEO.
  - **Payload de entrada**: Campos opcionales a modificar (`name`, `city`, `country`, `lat`, `lng`).

* **`DELETE /airports/{iata_code}`**
  - **Descripción**: Elimina por completo un aeropuerto.
  - **Acción**: Lo borra de MongoDB, de Redis GEO (`ZREM`) y de la lista de popularidad en Redis (`ZREM`).

### 2. Consultas Geoespaciales y Estadísticas

* **`GET /airports/nearby?lat=...&lng=...&radius=...`**
  - **Descripción**: Busca aeropuertos dentro de un radio de acción.
  - **Parámetros**:
    - `lat`: Latitud del punto central.
    - `lng`: Longitud del punto central.
    - `radius`: Radio de búsqueda en kilómetros (km).
  - **Acción**: Ejecuta un comando `GEORADIUS` en Redis GEO para obtener los códigos IATA ordenados por cercanía. Luego cruza esos códigos con MongoDB para traer los detalles de cada uno manteniendo el orden de distancia calculado por Redis.

* **`GET /airports/popular`**
  - **Descripción**: Devuelve el Top 10 de aeropuertos más visitados en las últimas 24 horas.
  - **Acción**: Obtiene el ranking ordenado de mayor a menor desde Redis Popularidad y cruza los resultados con MongoDB para añadir el nombre, ciudad y país de cada aeropuerto en la respuesta.

---

## 🎨 Frontend Interactivo (Leaflet & Dark Theme)

El frontend web se despliega en el puerto `8080` (servido a través de **Nginx**) y ofrece una interfaz adaptativa y de estética premium:

* **Mapa Dark Mode**: Utiliza los mosaicos minimalistas oscuros de *CartoDB (Dark Matter)* para una visualización inmersiva de bajo contraste.
* **Marker Clustering**: Agrupa los miles de marcadores de aeropuertos dinámicamente en clusters para que el navegador mantenga un rendimiento óptimo de renderizado.
* **Popup con Consumo Directo de API**: Al hacer clic en el marcador de un aeropuerto, el mapa se centra suavemente, envía un `GET` en tiempo real a la API para obtener sus datos más recientes e incrementa su popularidad de manera transparente.
* **Búsqueda Interactiva por Mapa**: Permite configurar un radio en kilómetros desde la barra lateral y hacer clic en cualquier parte del mapa. Esto genera un círculo punteado interactivo en pantalla y carga inmediatamente en el sidebar los aeropuertos cercanos ordenados por distancia.
* **Top 10 en Tiempo Real**: Muestra el ranking de popularidad en vivo con medallas de color personalizadas para el podio (Oro, Plata y Bronce) e interactividad que permite centrar el mapa al hacer clic en cualquiera de las posiciones.

---

## 🚀 Instrucciones de Despliegue con Docker Compose

Toda la infraestructura de servicios está lista para iniciarse de manera sencilla.

### Requisitos previos
* Tener instalado **Docker** y **Docker Compose**.

### Paso 1: Iniciar los contenedores
Ejecuta el siguiente comando en la raíz del proyecto (donde se encuentra el archivo `docker-compose.yml`):

```bash
docker-compose up --build
```

Esto levantará los siguientes servicios de manera automática:
* `mongo-db` en el puerto `27017`
* `redis-geo` en el puerto `6379`
* `redis-pop` en el puerto `6380` (interno `6379`)
* `backend` en el puerto `3000` (con inicialización automática de datos)
* `frontend` en el puerto `8080`

### Paso 2: Probar el sistema
* **Interfaz Gráfica**: Abre tu navegador e ingresa a `http://localhost:8080`.
* **Prueba de API**: Accede a los endpoints a través de `http://localhost:3000/airports`.

---

## 📥 Importación Manual de Datos (Alternativa)

Si por alguna razón se prefiere realizar la carga de datos en MongoDB manualmente directamente en el contenedor, se pueden seguir estos pasos:

1. **Copiar el archivo JSON al contenedor de MongoDB**:
   ```bash
   docker cp backend/airports.json mongo-aeropuertos:/tmp/airports.json
   ```
2. **Ejecutar la herramienta de importación de Mongo dentro del contenedor**:
   ```bash
   docker exec -it mongo-aeropuertos mongoimport --db airport_db --collection airports --drop --file /tmp/airports.json --jsonArray
   ```
*(Nota: la importación manual solo carga los datos en MongoDB. Para poblar las coordenadas en Redis GEO se recomienda reiniciar el backend o bien hacer uso de la API REST).*

---

## 📂 Estructura del Directorio del Proyecto

```text
api-aeropuertos/
├── docker-compose.yml       # Orquestación de servicios Docker
├── backend/
│   ├── src/
│   │   ├── index.js         # Entrada de la aplicación, conexiones e inicialización
│   │   ├── models/
│   │   │   └── Airport.js   # Esquema Mongoose para MongoDB
│   │   └── routes/
│   │       └── airports.js  # Lógica de rutas de la API, MongoDB y clientes Redis
│   ├── airports.json        # Datos fuentes de aeropuertos para el seeding inicial
│   ├── Dockerfile           # Configuración de Docker para el backend
│   └── package.json         # Dependencias (Express, Mongoose, Redis)
└── frontend/
    ├── index.html           # Interfaz principal (Estructura de sidebar y contenedor del mapa)
    ├── script.js            # Lógica Leaflet, eventos del mapa y consumo de API
    └── style.css            # Estilos personalizados oscuros, transiciones y glassmorphism
```
