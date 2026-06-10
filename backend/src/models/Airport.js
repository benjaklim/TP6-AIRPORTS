const mongoose = require('mongoose');

const airportSchema = new mongoose.Schema({
  iata_code: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true,
    uppercase: true
  },
  name: {
    type: String,
    required: true
  },
  city: {
    type: String,
    default: 'Desconocido'
  },
  country: {
    type: String,
    default: 'Desconocido'
  },
  lat: {
    type: Number,
    required: true
  },
  lng: {
    type: Number,
    required: true
  }
}, {
  timestamps: true // Agrega createdAt y updatedAt automáticamente
});

module.exports = mongoose.model('Airport', airportSchema);
