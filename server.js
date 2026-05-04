const express = require('express');
const http = require('http');
const { WebSocketServer } = require('ws');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const User = require('./models/User');
const Stock = require('./models/Stock');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// ========== MIDDLEWARE ==========
app.use(cors());
app.use(express.json());

// ========== MONGODB ==========
mongoose.connect(process.env.MONGODB_URI)
    .then(() => console.log('✅ MongoDB connected'))
    .catch(err => console.error('❌ MongoDB error:', err));

// ========== AUTH MIDDLEWARE ==========
const authMiddleware = (req, res, next) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
        return res.status(401).json({ error: 'No token provided' });
    }
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.userId = decoded.userId;
        next();
    } catch (err) {
        res.status(401).json({ error: 'Invalid token' });
    }
};

// ========== REST API ==========

// REGISTER
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        
        const existing = await User.findOne({ username });
        if (existing) {
            return res.status(400).json({ error: 'Username already exists' });
        }
        
        const hashedPassword = await bcrypt.hash(password, 10);
        const user = await User.create({
            username,
            password: hashedPassword,
            balance: 10000,
            holdings: []
        });

        const ticker = `$${username.toUpperCase().slice(0, 4)}`;
        await Stock.create({
            ticker: ticker,
            name: `${username}'s Company`,
            price: 100,
            ownerId: user._id,
            ownerName: username
        });
        
        
        const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: '24h' });
        
        res.json({ token, user: { id: user._id, username: user.username, balance: user.balance } });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// LOGIN
app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        
        const user = await User.findOne({ username });
        if (!user) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        
        const valid = await bcrypt.compare(password, user.password);
        if (!valid) {
            return res.status(401).json({ error: 'Invalid credentials' });
        }
        
        const token = jwt.sign({ userId: user._id }, process.env.JWT_SECRET, { expiresIn: '24h' });
        
        res.json({ token, user: { id: user._id, username: user.username, balance: user.balance, holdings: user.holdings } });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET ALL STOCKS
app.get('/api/stocks', async (req, res) => {
    try {
        const stocks = await Stock.find();
        res.json(stocks);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE STOCK PRICE (только владелец)
app.put('/api/stocks/:ticker', authMiddleware, async (req, res) => {
    try {
        const { ticker } = req.params;
        const { price } = req.body;
        
        const stock = await Stock.findOne({ ticker: ticker.toUpperCase() });
        if (!stock) {
            return res.status(404).json({ error: 'Stock not found' });
        }
        
        if (stock.ownerId.toString() !== req.userId) {
            return res.status(403).json({ error: 'You do not own this stock' });
        }
        
        stock.price = price;
        await stock.save();
        
        // BROADCAST всем подключенным WebSocket клиентам
        const message = JSON.stringify({
            type: 'TICKER_UPDATE',
            payload: { ticker: stock.ticker, price: stock.price }
        });
        
        wss.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(message);
            }
        });
        
        res.json(stock);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// BUY STOCK
app.post('/api/buy', authMiddleware, async (req, res) => {
    try {
        const { ticker, shares } = req.body;
        
        const stock = await Stock.findOne({ ticker: ticker.toUpperCase() });
        if (!stock) {
            return res.status(404).json({ error: 'Stock not found' });
        }
        
        const totalCost = stock.price * shares;
        
        const user = await User.findById(req.userId);
        if (user.balance < totalCost) {
            return res.status(400).json({ error: 'Insufficient funds' });
        }
        
        user.balance -= totalCost;
        
        const existingHolding = user.holdings.find(h => h.ticker === ticker.toUpperCase());
        if (existingHolding) {
            existingHolding.shares += shares;
        } else {
            user.holdings.push({ ticker: ticker.toUpperCase(), shares });
        }
        
        await user.save();
        
        res.json({ balance: user.balance, holdings: user.holdings });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// SELL STOCK
app.post('/api/sell', authMiddleware, async (req, res) => {
    try {
        const { ticker, shares } = req.body;
        
        const stock = await Stock.findOne({ ticker: ticker.toUpperCase() });
        if (!stock) {
            return res.status(404).json({ error: 'Stock not found' });
        }
        
        const user = await User.findById(req.userId);
        const holding = user.holdings.find(h => h.ticker === ticker.toUpperCase());
        
        if (!holding || holding.shares < shares) {
            return res.status(400).json({ error: 'Not enough shares' });
        }
        
        const totalValue = stock.price * shares;
        user.balance += totalValue;
        
        holding.shares -= shares;
        if (holding.shares === 0) {
            user.holdings = user.holdings.filter(h => h.ticker !== ticker.toUpperCase());
        }
        
        await user.save();
        
        res.json({ balance: user.balance, holdings: user.holdings });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ========== WEBSOCKET (Секретный Handshake с JWT) ==========
wss.on('connection', (ws, req) => {
    // Извлекаем токен из Sec-WebSocket-Protocol
    const protocol = req.headers['sec-websocket-protocol'];
    let token = null;
    
    if (protocol) {
        const protocols = protocol.split(',');
        for (let p of protocols) {
            if (p.trim().startsWith('jwt_')) {
                token = p.trim().replace('jwt_', '');
                break;
            }
        }
    }
    
    if (!token) {
        ws.close();
        return;
    }
    
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        ws.userId = decoded.userId;
        console.log(`✅ WebSocket connected for user: ${decoded.userId}`);
    } catch (err) {
        ws.close();
        return;
    }
    
    ws.on('close', () => {
        console.log('❌ WebSocket disconnected');
    });
});

// ========== START SERVER ==========
const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
    console.log(`🔌 WebSocket server ready on ws://localhost:${PORT}`);
});