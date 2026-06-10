const express = require('express');
const mongoose = require('mongoose');
const { createClient } = require('redis');
const fs = require('fs');
const path = require('path');

const Airport = require('./models/Airport');

const app = express();
app.use(express.json());

// Middleware de CORS
app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
        return res.sendStatus(200);
    }
    next();
});

// Variables de entorno con valores por defecto para desarrollo local
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/airport_db';
const REDIS_GEO_URL = process.env.REDIS_GEO_URL || 'redis://localhost:6379';
const REDIS_POP_URL = process.env.REDIS_POP_URL || 'redis://localhost:6380';

// Clientes de Redis
const redisGeoClient = createClient({ url: REDIS_GEO_URL });
const redisPopClient = createClient({ url: REDIS_POP_URL });

redisGeoClient.on('error', (err) => console.error('❌ Redis GEO Error:', err));
redisPopClient.on('error', (err) => console.error('❌ Redis Popularidad Error:', err));

// Función para inicializar y cargar datos
async function inicializarSistema() {
    try {
        // 1. Conexiones
        console.log('🔌 Conectando a MongoDB...');
        await mongoose.connect(MONGO_URI);
        console.log('✅ MongoDB conectado.');

        console.log('🔌 Conectando a Redis GEO...');
        await redisGeoClient.connect();
        console.log('✅ Redis GEO conectado.');

        console.log('🔌 Conectando a Redis Popularidad...');
        await redisPopClient.connect();
        console.log('✅ Redis Popularidad conectado.');

        // 2. Carga inicial de datos (Seed)
        const count = await Airport.countDocuments();
        if (count === 0) {
            console.log('🚚 Base de datos vacía. Iniciando carga masiva desde airports.json...');
            
            const filePath = path.join(__dirname, '../airports.json');
            if (!fs.existsSync(filePath)) {
                console.error(`❌ No se encontró el archivo airports.json en: ${filePath}`);
                return;
            }

            const rawData = fs.readFileSync(filePath, 'utf-8');
            const airports = JSON.parse(rawData);

            // Filtrar duplicados por iata_code en el JSON de entrada
            const iataSet = new Set();
            const uniqueAirports = [];
            for (const airport of airports) {
                if (airport.iata_code) {
                    const code = airport.iata_code.toUpperCase().trim();
                    if (!iataSet.has(code)) {
                        iataSet.add(code);
                        uniqueAirports.push({
                            iata_code: code,
                            name: airport.name,
                            city: airport.city || "Desconocido",
                            country: airport.country || "Desconocido",
                            lat: airport.lat,
                            lng: airport.lng
                        });
                    }
                }
            }

            // 2.1 Guardar en MongoDB
            console.log(`⏳ Guardando ${uniqueAirports.length} aeropuertos únicos en MongoDB (se omitieron ${airports.length - uniqueAirports.length} duplicados)...`);
            await Airport.insertMany(uniqueAirports);
            console.log('✅ Datos guardados en MongoDB.');

            // 2.2 Guardar en Redis GEO
            console.log('⏳ Indexando posiciones en Redis GEO...');
            const baches = [];
            for (const airport of uniqueAirports) {
                baches.push({
                    longitude: airport.lng,
                    latitude: airport.lat,
                    member: airport.iata_code
                });

                // Enviamos a Redis en grupos de 1000
                if (baches.length === 1000) {
                    await redisGeoClient.geoAdd('airports-geo', baches);
                    baches.length = 0;
                }
            }
            // Enviar elementos restantes
            if (baches.length > 0) {
                await redisGeoClient.geoAdd('airports-geo', baches);
            }
            console.log(`🎉 Carga inicial completada. ${airports.length} aeropuertos importados exitosamente.`);
        } else {
            console.log('💡 Los datos ya estaban cargados en MongoDB y Redis.');
        }

    } catch (error) {
        console.error('❌ Error durante la inicialización del sistema:', error);
        process.exit(1);
    }
}

// Iniciar servidor y base de datos
inicializarSistema().then(() => {
    // Importar y registrar las rutas de aeropuertos
    const createAirportsRouter = require('./routes/airports');
    const airportsRouter = createAirportsRouter(redisGeoClient, redisPopClient);
    app.use('/airports', airportsRouter);
    app.use('/api/airports', airportsRouter);

    app.listen(PORT, () => {
        console.log(`🚀 Servidor Express escuchando en http://localhost:${PORT}`);
    });
});