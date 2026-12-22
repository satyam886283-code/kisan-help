
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
require("dotenv").config();

const app = express();

app.use(cors());
app.use(express.json());

// PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  }
});

// Home route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Kisan Help Backend is running"
  });
});

// Database connection test
app.get("/db-test", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW() AS time");

    res.json({
      success: true,
      message: "PostgreSQL connected successfully",
      time: result.rows[0].time
    });

  } catch (error) {
    console.error("Database error:", error.message);

    res.status(500).json({
      success: false,
      message: "Database connection failed"
    });
  }
});

// Create Farmers Table
async function createFarmersTable() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS farmers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        state VARCHAR(100),
        district VARCHAR(100),
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    console.log("Farmers table created successfully");

  } catch (error) {
    console.error("Table creation error:", error.message);
  }
}

// Start server after table setup
async function startServer() {
  await createFarmersTable();

  const PORT = process.env.PORT || 3000;

  app.listen(PORT, () => {
    console.log(`Kisan Help server running on port ${PORT}`);
  });
}

startServer();
