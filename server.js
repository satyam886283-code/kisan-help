
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
require("dotenv").config();

const app = express();

app.use(cors());
app.use(express.json());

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

// Database test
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
}

// API 1: Add Farmer
app.post("/farmers", async (req, res) => {
  try {
    const { name, state, district } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid farmer name is required"
      });
    }

    if (
      (state !== undefined && typeof state !== "string") ||
      (district !== undefined && typeof district !== "string")
    ) {
      return res.status(400).json({
        success: false,
        message: "State and district must be text"
      });
    }

    const result = await pool.query(
      `INSERT INTO farmers (name, state, district)
       VALUES ($1, $2, $3)
       RETURNING id, name, state, district, created_at`,
      [
        name.trim(),
        state?.trim() || null,
        district?.trim() || null
      ]
    );

    res.status(201).json({
      success: true,
      message: "Farmer saved successfully",
      farmer: result.rows[0]
    });
  } catch (error) {
    console.error("Add farmer error:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not save farmer"
    });
  }
});

// API 2: Get All Farmers
app.get("/farmers", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, state, district, created_at
       FROM farmers
       ORDER BY id DESC`
    );

    res.json({
      success: true,
      total: result.rowCount,
      farmers: result.rows
    });
  } catch (error) {
    console.error("Get farmers error:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not fetch farmers"
    });
  }
});

// API 3: Get Farmer By ID
app.get("/farmers/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid farmer ID"
      });
    }

    const result = await pool.query(
      `SELECT id, name, state, district, created_at
       FROM farmers
       WHERE id = $1`,
      [id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: "Farmer not found"
      });
    }

    res.json({
      success: true,
      farmer: result.rows[0]
    });
  } catch (error) {
    console.error("Get farmer error:", error.message);
    res.status(500).json({
      success: false,
      message: "Could not fetch farmer"
    });
  }
});

// Start Server
async function startServer() {
  try {
    await createFarmersTable();

    const PORT = process.env.PORT || 3000;

    app.listen(PORT, () => {
      console.log(`Kisan Help server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
