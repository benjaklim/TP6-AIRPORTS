const express = require('express');
const Airport = require('../models/Airport');

function createAirportsRouter(redisGeoClient, redisPopClient) {
    const router = express.Router();

    // 1. POST /airports -> Crear aeropuerto
    router.post('/', async (req, res) => {
        try {
            const { iata_code, name, city, country, lat, lng } = req.body;

            if (!iata_code || !name || !city || lat === undefined || lng === undefined) {
                return res.status(400).json({ error: 'Faltan campos obligatorios' });
            }

            // Validar si ya existe
            const existe = await Airport.findOne({ iata_code: iata_code.toUpperCase() });
            if (existe) {
                return res.status(409).json({ error: `El aeropuerto con código IATA ${iata_code} ya existe` });
            }

            // Guardar en MongoDB
            const nuevoAeropuerto = new Airport({
                iata_code: iata_code.toUpperCase(),
                name,
                city,
                country: country || "Desconocido",
                lat: parseFloat(lat),
                lng: parseFloat(lng)
            });
            await nuevoAeropuerto.save();

            // Agregar a Redis GEO
            await redisGeoClient.geoAdd('airports-geo', {
                longitude: parseFloat(lng),
                latitude: parseFloat(lat),
                member: iata_code.toUpperCase()
            });

            res.status(201).json(nuevoAeropuerto);
        } catch (error) {
            console.error('Error en POST /airports:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    // 2. GET /airports -> Obtener todos los aeropuertos
    router.get('/', async (req, res) => {
        try {
            const airports = await Airport.find();
            res.json(airports);
        } catch (error) {
            console.error('Error en GET /airports:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    // 3. GET /airports/nearby -> Buscar por geolocalización (Debe declararse ANTES de /:iata_code para evitar conflictos de ruta)
    router.get('/nearby', async (req, res) => {
        try {
            const { lat, lng, radius } = req.query;

            if (!lat || !lng || !radius) {
                return res.status(400).json({ error: 'Faltan parámetros requeridos: lat, lng, radius' });
            }

            const parsedLat = parseFloat(lat);
            const parsedLng = parseFloat(lng);
            const parsedRadius = parseFloat(radius);

            if (isNaN(parsedLat) || isNaN(parsedLng) || isNaN(parsedRadius)) {
                return res.status(400).json({ error: 'Los parámetros lat, lng y radius deben ser numéricos' });
            }

            // 1. Buscar IATAs cercanos en Redis GEO (ordenados por distancia por defecto)
            const nearbyIatas = await redisGeoClient.geoRadius(
                'airports-geo',
                { longitude: parsedLng, latitude: parsedLat },
                parsedRadius,
                'km'
            );

            if (nearbyIatas.length === 0) {
                return res.json([]);
            }

            // 2. Buscar datos detallados en MongoDB
            const airports = await Airport.find({ iata_code: { $in: nearbyIatas } });

            // 3. Mapear y ordenar los resultados de MongoDB para mantener el orden de cercanía de Redis
            const airportMap = {};
            airports.forEach(a => {
                airportMap[a.iata_code] = a;
            });

            const sortedAirports = nearbyIatas
                .map(iata => airportMap[iata])
                .filter(Boolean); // Filtrar por si alguno fue borrado de Mongo pero sigue en Redis

            res.json(sortedAirports);
        } catch (error) {
            console.error('Error en GET /airports/nearby:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    // 4. GET /airports/popular -> Obtener ranking de popularidad
    router.get('/popular', async (req, res) => {
        try {
            // Obtener el Top 10 de aeropuertos más visitados
            // zRangeWithScores devuelve [{ value: 'IATA', score: X }, ...]
            const popularRaw = await redisPopClient.zRangeWithScores(
                'airport_popularity',
                0,
                9,
                { REV: true }
            );

            if (popularRaw.length === 0) {
                return res.json([]);
            }

            // Extraer códigos IATA y buscar en MongoDB
            const iataCodes = popularRaw.map(item => item.value);
            const airports = await Airport.find({ iata_code: { $in: iataCodes } });

            // Mapear por código IATA para cruzar con el score
            const airportMap = {};
            airports.forEach(a => {
                airportMap[a.iata_code] = a;
            });

            // Combinar datos del aeropuerto y las visitas en orden de popularidad
            const popularList = popularRaw
                .map(item => {
                    const airportData = airportMap[item.value];
                    if (!airportData) return null;
                    return {
                        ...airportData.toObject(),
                        visits: item.score
                    };
                })
                .filter(Boolean);

            res.json(popularList);
        } catch (error) {
            console.error('Error en GET /airports/popular:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    // 5. GET /airports/:iata_code -> Obtener un aeropuerto individual e incrementar popularidad
    router.get('/:iata_code', async (req, res) => {
        try {
            const iata = req.params.iata_code.toUpperCase();
            const airport = await Airport.findOne({ iata_code: iata });

            if (!airport) {
                return res.status(404).json({ error: `Aeropuerto con código IATA ${iata} no encontrado` });
            }

            // Incrementar contador en Redis Popularidad (ZINCRBY)
            await redisPopClient.zIncrBy('airport_popularity', 1, iata);
            
            // Establecer expiración automática a 1 día (86400 segundos) para el set completo
            await redisPopClient.expire('airport_popularity', 86400);

            res.json(airport);
        } catch (error) {
            console.error('Error en GET /airports/:iata_code:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    // 6. PUT /airports/:iata_code -> Modificar aeropuerto
    router.put('/:iata_code', async (req, res) => {
        try {
            const iata = req.params.iata_code.toUpperCase();
            const { name, city, country, lat, lng } = req.body;

            const airport = await Airport.findOne({ iata_code: iata });
            if (!airport) {
                return res.status(404).json({ error: `Aeropuerto con código IATA ${iata} no encontrado` });
            }

            // Actualizar campos en MongoDB
            if (name) airport.name = name;
            if (city) airport.city = city;
            if (country) airport.country = country;
            
            let coordsChanged = false;
            if (lat !== undefined) {
                airport.lat = parseFloat(lat);
                coordsChanged = true;
            }
            if (lng !== undefined) {
                airport.lng = parseFloat(lng);
                coordsChanged = true;
            }

            await airport.save();

            // Si cambiaron las coordenadas, actualizar Redis GEO
            if (coordsChanged) {
                await redisGeoClient.geoAdd('airports-geo', {
                    longitude: airport.lng,
                    latitude: airport.lat,
                    member: iata
                });
            }

            res.json(airport);
        } catch (error) {
            console.error('Error en PUT /airports/:iata_code:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    // 7. DELETE /airports/:iata_code -> Eliminar aeropuerto
    router.delete('/:iata_code', async (req, res) => {
        try {
            const iata = req.params.iata_code.toUpperCase();

            // 1. Eliminar de MongoDB
            const resultado = await Airport.deleteOne({ iata_code: iata });
            if (resultado.deletedCount === 0) {
                return res.status(404).json({ error: `Aeropuerto con código IATA ${iata} no encontrado` });
            }

            // 2. Eliminar de Redis GEO (ZREM)
            await redisGeoClient.zRem('airports-geo', iata);

            // 3. Eliminar de Redis Popularidad (ZREM)
            await redisPopClient.zRem('airport_popularity', iata);

            res.json({ message: `Aeropuerto ${iata} eliminado correctamente de MongoDB, Redis GEO y Redis Popularidad.` });
        } catch (error) {
            console.error('Error en DELETE /airports/:iata_code:', error);
            res.status(500).json({ error: 'Error interno del servidor' });
        }
    });

    return router;
}

module.exports = createAirportsRouter;
