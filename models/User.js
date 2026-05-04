const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    username: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        minlength: 3,
        maxlength: 20
    },
    password: {
        type: String,
        required: true
    },
    balance: {
        type: Number,
        default: 10000,
        min: 0
    },
    holdings: [{
        ticker: String,
        shares: { type: Number, default: 0 }
    }]
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);