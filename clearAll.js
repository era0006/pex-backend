require('dotenv').config();
const mongoose = require('mongoose');
const Stock = require('./models/Stock');
const User = require('./models/User');

async function clearAll() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log('✅ Connected\n');
        
        // Удаляем ВСЕ акции
        const stocksDeleted = await Stock.deleteMany({});
        console.log(`✅ Deleted ${stocksDeleted.deletedCount} stocks`);
        
        // Удаляем ВСЕХ пользователей
        const usersDeleted = await User.deleteMany({});
        console.log(`✅ Deleted ${usersDeleted.deletedCount} users`);
        
        await mongoose.disconnect();
        console.log('\n✨ Database is clean!');
        console.log('👉 Now restart server and register a new user');
    } catch (err) {
        console.error('❌ Error:', err);
    }
}

clearAll();