const mongoose = require('mongoose');

// A database on the same machine as the server (127.0.0.1 / localhost) lives inside the server's own disk.
// On a hosting platform (Render, Railway, Docker, Heroku ...) that disk is wiped at every redeploy, which erases ALL data.
// Production must therefore use a managed MongoDB (for example MongoDB Atlas).
const isLocalUri = (uri) => /^mongodb(\+srv)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)([:/,?]|$)/i.test(uri || '');

// Connects to MongoDB using the URI stored in .env
const connectDB = async () => {
  const uri = process.env.MONGO_URI;
  if (process.env.NODE_ENV === 'production' && isLocalUri(uri) && process.env.ALLOW_LOCAL_DB !== 'true') {
    console.error(
      'MONGO_URI points to a database on this same machine, but NODE_ENV=production.\n' +
      'Data stored there is LOST every time the server is redeployed. Use a persistent MongoDB such as MongoDB Atlas\n' +
      '(mongodb+srv://...). If you really run MongoDB on a persistent volume, set ALLOW_LOCAL_DB=true to continue.'
    );
    process.exit(1);
  }
  try {
    const conn = await mongoose.connect(uri);
    console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
  } catch (error) {
    console.error(`MongoDB connection error: ${error.message}`);
    process.exit(1);
  }
};

module.exports = connectDB;
module.exports.isLocalUri = isLocalUri;
