
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const crypto = require("crypto");
const { promisify } = require("util");

require("dotenv").config();

const app = express();
const scrypt = promisify(crypto.scrypt);

app.use(cors());
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false
  }
});

// Password security
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");

  const derivedKey = await scrypt(password, salt, 64);

  return salt + ":" + derivedKey.toString("hex");
}

async function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");

  if (parts.length !== 2) return false;

  const salt = parts[0];
  const originalHash = Buffer.from(parts[1], "hex");

  const derivedKey = await scrypt(password, salt, 64);

  return (
    originalHash.length === derivedKey.length &&
    crypto.timingSafeEqual(originalHash, derivedKey)
  );
}

function hashToken(token) {
  return crypto.createHash("sha256")
    .update(token)
    .digest("hex");
}

// Database tables
async function createTables() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS farmers (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      state VARCHAR(100),
      district VARCHAR(100),
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Existing farmers table migration
  await pool.query(`
    ALTER TABLE farmers
    ADD COLUMN IF NOT EXISTS password_hash TEXT
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS farmer_sessions (
      id SERIAL PRIMARY KEY,
      farmer_id INTEGER NOT NULL
        REFERENCES farmers(id) ON DELETE CASCADE,
      token_hash TEXT UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  console.log("Database tables ready");
}

// Home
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
    console.error(error.message);

    res.status(500).json({
      success: false,
      message: "Database connection failed"
    });
  }
});

// NEW: Register with password
app.post("/register", async (req, res) => {
  try {
    const { name, state, district, password } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid name is required"
      });
    }

    if (
      typeof state !== "string" ||
      !state.trim() ||
      typeof district !== "string" ||
      !district.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "State and district are required"
      });
    }

    if (
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 128
    ) {
      return res.status(400).json({
        success: false,
        message: "Password must be 8 to 128 characters"
      });
    }

    const passwordHash = await hashPassword(password);

    const result = await pool.query(
      `INSERT INTO farmers
       (name, state, district, password_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, state, district, created_at`,
      [
        name.trim(),
        state.trim(),
        district.trim(),
        passwordHash
      ]
    );

    res.status(201).json({
      success: true,
      message: "Registration successful",
      farmer: result.rows[0]
    });

  } catch (error) {
    console.error("Registration error:", error.message);

    res.status(500).json({
      success: false,
      message: "Registration failed"
    });
  }
});

// NEW: Login
app.post("/login", async (req, res) => {
  try {
    const { farmerId, password } = req.body;

    const id = Number(farmerId);

    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      typeof password !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid Farmer ID and password required"
      });
    }

    const result = await pool.query(
      `SELECT id, name, state, district, password_hash
       FROM farmers
       WHERE id = $1`,
      [id]
    );

    if (
      result.rowCount === 0 ||
      !result.rows[0].password_hash
    ) {
      return res.status(401).json({
        success: false,
        message: "Farmer ID or password is incorrect"
      });
    }

    const farmer = result.rows[0];

    const valid = await verifyPassword(
      password,
      farmer.password_hash
    );

    if (!valid) {
      return res.status(401).json({
        success: false,
        message: "Farmer ID or password is incorrect"
      });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashToken(token);

    await pool.query(
      `INSERT INTO farmer_sessions
       (farmer_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + INTERVAL '7 days')`,
      [farmer.id, tokenHash]
    );

    delete farmer.password_hash;

    res.json({
      success: true,
      message: "Login successful",
      token,
      farmer
    });

  } catch (error) {
    console.error("Login error:", error.message);

    res.status(500).json({
      success: false,
      message: "Login failed"
    });
  }
});

// Authentication middleware
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Please login first"
      });
    }

    const token = authHeader.slice(7);

    if (!/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(401).json({
        success: false,
        message: "Invalid session"
      });
    }

    const result = await pool.query(
      `SELECT farmer_id
       FROM farmer_sessions
       WHERE token_hash = $1
       AND expires_at > NOW()`,
      [hashToken(token)]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({
        success: false,
        message: "Session expired. Please login again."
      });
    }

    req.farmerId = result.rows[0].farmer_id;
    req.tokenHash = hashToken(token);

    next();

  } catch (error) {
    console.error("Authentication error:", error.message);

    res.status(500).json({
      success: false,
      message: "Authentication failed"
    });
  }
}

// NEW: My profile
app.get("/me", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, state, district, created_at
       FROM farmers
       WHERE id = $1`,
      [req.farmerId]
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
    console.error(error.message);

    res.status(500).json({
      success: false,
      message: "Could not load profile"
    });
  }
});

// NEW: Logout
app.post("/logout", authenticate, async (req, res) => {
  try {
    await pool.query(
      `DELETE FROM farmer_sessions
       WHERE token_hash = $1`,
      [req.tokenHash]
    );

    res.json({
      success: true,
      message: "Logout successful"
    });

  } catch (error) {
    console.error(error.message);

    res.status(500).json({
      success: false,
      message: "Logout failed"
    });
  }
});

// OLD: Add Farmer API (kept for old test form)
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

    const result = await pool.query(
      `INSERT INTO farmers (name, state, district)
       VALUES ($1, $2, $3)
       RETURNING id, name, state, district, created_at`,
      [
        name.trim(),
        typeof state === "string" ? state.trim() : null,
        typeof district === "string" ? district.trim() : null
      ]
    );

    res.status(201).json({
      success: true,
      message: "Farmer saved successfully",
      farmer: result.rows[0]
    });

  } catch (error) {
    console.error(error.message);

    res.status(500).json({
      success: false,
      message: "Could not save farmer"
    });
  }
});

// Get All Farmers (existing API)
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
    console.error(error.message);

    res.status(500).json({
      success: false,
      message: "Could not fetch farmers"
    });
  }
});

// Get Farmer By ID (existing API)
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
    console.error(error.message);

    res.status(500).json({
      success: false,
      message: "Could not fetch farmer"
    });
  }
});

// Start server
async function startServer() {
  try {
    await createTables();

    const PORT = process.env.PORT || 3000;

    app.listen(PORT, () => {
      console.log("Kisan Help server running on port " + PORT);
    });

  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
