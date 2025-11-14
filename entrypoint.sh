#!/bin/bash
set -e

# Ensure Bun is in PATH
export PATH="/root/.bun/bin:$PATH"

echo "==================================="
echo "TEE Agent - Entrypoint Script"
echo "==================================="

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
  echo "📦 Installing dependencies..."
  bun install
else
  echo "✅ Dependencies already installed"
fi

# Start the agent in the background
echo "🚀 Starting TEE Agent..."
bun run start > /tmp/agent.log 2>&1 &
AGENT_PID=$!

echo "✅ Agent started with PID: $AGENT_PID"
echo "📋 Agent logs available at: /tmp/agent.log"

# Wait for agent to be ready
echo "⏳ Waiting for agent to be ready..."
MAX_RETRIES=30
RETRY_COUNT=0
while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
  if curl -s http://localhost:${PORT:-3000}/health > /dev/null 2>&1 || \
     curl -s http://localhost:${PORT:-3000}/ > /dev/null 2>&1; then
    echo "✅ Agent is ready!"
    break
  fi
  RETRY_COUNT=$((RETRY_COUNT + 1))
  echo "Attempt $RETRY_COUNT/$MAX_RETRIES - Agent not ready yet..."
  sleep 2
done

if [ $RETRY_COUNT -eq $MAX_RETRIES ]; then
  echo "⚠️  Agent health check timed out, but continuing..."
  echo "📋 Recent agent logs:"
  tail -n 20 /tmp/agent.log
fi

# Run client if requested
if [ "$RUN_CLIENT" = "true" ]; then
  echo ""
  echo "==================================="
  echo "🔧 Running TEE Client..."
  echo "==================================="
  echo ""
  bun run client
  echo ""
  echo "✅ Client execution completed"
else
  echo ""
  echo "ℹ️  Client not started (set RUN_CLIENT=true to enable)"
fi

# Function to handle shutdown
shutdown() {
  echo ""
  echo "🛑 Shutting down..."
  if kill -0 $AGENT_PID 2>/dev/null; then
    echo "Stopping agent (PID: $AGENT_PID)..."
    kill -TERM $AGENT_PID
    wait $AGENT_PID 2>/dev/null || true
  fi
  echo "✅ Shutdown complete"
  exit 0
}

# Trap signals for graceful shutdown
trap shutdown SIGTERM SIGINT

# Keep the container running and show agent logs
echo ""
echo "==================================="
echo "📊 Agent is running - Monitoring logs"
echo "Press Ctrl+C to stop"
echo "==================================="
echo ""

# Tail the agent logs
tail -f /tmp/agent.log &
TAIL_PID=$!

# Wait for the agent process
wait $AGENT_PID

# If agent exits, show the exit code and logs
AGENT_EXIT_CODE=$?
echo ""
echo "⚠️  Agent process exited with code: $AGENT_EXIT_CODE"
echo "📋 Last 50 lines of agent logs:"
tail -n 50 /tmp/agent.log

# Stop tailing logs
kill $TAIL_PID 2>/dev/null || true

# Exit with the same code as the agent
exit $AGENT_EXIT_CODE
