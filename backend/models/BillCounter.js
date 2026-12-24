const mongoose = require('mongoose');

// One atomic sequence per bill prefix, shared by every connected device.
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, required: true, default: 0 }
}, { versionKey: false });

module.exports = mongoose.model('BillCounter', schema);
