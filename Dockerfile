# =================================================================
# CROSTI APP - MULTI-STAGE DOCKER BUILD
# =================================================================
# Optimized Next.js 16 production build with minimal image size
# Uses Alpine Linux for security and smaller footprint
# =================================================================

# -----------------------------------------------------------------
# STAGE 1: BASE - Common dependencies
# -----------------------------------------------------------------
FROM node:20-alpine AS base

# Install system dependencies
RUN apk add --no-cache libc6-compat

# Set working directory
WORKDIR /app

# -----------------------------------------------------------------
# STAGE 2: DEPENDENCIES - Install node modules
# -----------------------------------------------------------------
# -----------------------------------------------------------------
# STAGE 2: DEPENDENCIES - Install node modules
# -----------------------------------------------------------------
FROM base AS deps

# Copy package files.
# Se usa package-lock.json (npm), que es el lockfile que el proyecto mantiene:
# así el contenedor instala exactamente el mismo árbol de dependencias que en
# desarrollo. `npm ci` falla de forma explícita si el lockfile y package.json
# divergen, en lugar de resolver versiones distintas en silencio.
COPY package.json package-lock.json ./

# Instala TODAS las dependencias (incluidas las de desarrollo): el build de
# Next.js necesita typescript y tailwind. La imagen final no las arrastra,
# porque sólo copia la salida `standalone`.
RUN npm ci

# -----------------------------------------------------------------
# STAGE 3: BUILDER - Build the application
# -----------------------------------------------------------------
FROM base AS builder

WORKDIR /app

# Copy dependencies from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy application source
COPY . .

# Set environment variables for build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build args for Next.js public variables.
# Next.js incrusta las NEXT_PUBLIC_* en el bundle DURANTE EL BUILD: si una no
# está aquí, en el contenedor vale undefined aunque se pase luego por env_file.
# Sin NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, /tienda/pago no puede cargar Stripe.js
# y el pago con tarjeta aparece como no disponible.
# Sólo claves PÚBLICAS: STRIPE_SECRET_KEY jamás debe entrar en el build.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_LOYALTY_ENABLED
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY

ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_LOYALTY_ENABLED=$NEXT_PUBLIC_LOYALTY_ENABLED
ENV NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=$NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY

# Build the Next.js application
# The standalone output mode is configured in next.config.mjs
RUN npm run build

# -----------------------------------------------------------------
# STAGE 4: RUNNER - Production image
# -----------------------------------------------------------------
FROM base AS runner

WORKDIR /app

# Set production environment
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Create system user for security (non-root)
RUN addgroup --system --gid 1001 nodejs && \
  adduser --system --uid 1001 nextjs

# Copy public assets
COPY --from=builder /app/public ./public

# Create .next directory with correct permissions
RUN mkdir .next && \
  chown nextjs:nodejs .next

# Copy Next.js standalone build
# This includes only necessary files for production
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# Switch to non-root user
USER nextjs

# Expose port
EXPOSE 3000

# Health check endpoint
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/api/health', (r) => {process.exit(r.statusCode === 200 ? 0 : 1)})"

# Start the application
CMD ["node", "server.js"]

# =================================================================
# BUILD INSTRUCTIONS
# =================================================================
#
# Build the image:
#   docker build -t crosti-app:latest .
#
# Run the container:
#   docker run -p 3000:3000 --env-file .env.local crosti-app:latest
#
# Build for specific platform:
#   docker build --platform linux/amd64 -t crosti-app:latest .
#
# Multi-platform build:
#   docker buildx build --platform linux/amd64,linux/arm64 -t crosti-app:latest .
#
# Image size optimization:
#   - Uses Alpine Linux (minimal base)
#   - Multi-stage build removes build dependencies
#   - Next.js standalone output includes only necessary files
#   - Non-root user for security
#
# Expected image size: ~200-300MB (vs ~1GB+ without optimization)
#
# =================================================================
