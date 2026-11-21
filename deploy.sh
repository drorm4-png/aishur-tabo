#!/bin/bash

# אישורטאבו - Deploy Script for Ubuntu 22.04 VPS
# Deployment script targeting Ubuntu 22.04
# Usage: ./deploy.sh example.com

set -e

# Color output for readability / צבעים להדפסה ברורה יותר
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Configuration / הגדרות
DOMAIN=${1:-""}
NODE_VERSION="18"
APP_NAME="ishurtabu"
APP_USER="ishurtabu"
APP_HOME="/opt/ishurtabu"
DEPLOY_REPO_PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Validation / בדיקת הקלט
if [ -z "$DOMAIN" ]; then
    echo -e "${RED}Error: Domain parameter is required${NC}"
    echo "Usage: ./deploy.sh example.com"
    exit 1
fi

# Helper functions / פונקציות עזר
log_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

log_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Step 1: Check and install Node.js / בדוק והתקן Node.js
log_info "Step 1: Checking Node.js installation..."
if ! command -v node &> /dev/null; then
    log_warn "Node.js not found, installing Node.js ${NODE_VERSION}..."

    # Add NodeSource repository / הוסף מאגר NodeSource
    curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | sudo -E bash -
    sudo apt-get install -y nodejs

    log_info "Node.js installed successfully"
else
    INSTALLED_NODE_VERSION=$(node -v | cut -d 'v' -f 2 | cut -d '.' -f 1)
    if [ "$INSTALLED_NODE_VERSION" -lt "$NODE_VERSION" ]; then
        log_warn "Node.js version ${INSTALLED_NODE_VERSION} is less than required ${NODE_VERSION}"
        curl -fsSL https://deb.nodesource.com/setup_${NODE_VERSION}.x | sudo -E bash -
        sudo apt-get install -y nodejs
        log_info "Node.js upgraded to version $(node -v)"
    else
        log_info "Node.js $(node -v) is installed"
    fi
fi

# Step 2: Install system dependencies / התקן תלויות מערכת
log_info "Step 2: Installing system dependencies..."
sudo apt-get update
sudo apt-get install -y \
    curl \
    git \
    build-essential \
    python3 \
    pkg-config \
    libssl-dev \
    libffi-dev \
    libnss3 \
    libgconf-3-6 \
    libx11-xcb1 \
    libxcb-dri3-0 \
    libxss1 \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcups2 \
    libdri2-1 \
    libgbm1 \
    libgtk-3-0 \
    libpango-1.0-0 \
    libpangocairo-1.0-0 \
    libxcomposite1 \
    libxcursor1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxi6 \
    libxinerama1 \
    libxrandr2 \
    libxrender1 \
    libxshmfence1 \
    libxvidcore4 \
    libx264-160 \
    fonts-liberation \
    xdg-utils \
    wget \
    certbot \
    python3-certbot-nginx

log_info "System dependencies installed"

# Step 3: Create application user and directories / צור משתמש וספריות
log_info "Step 3: Setting up application directory structure..."
if ! id "$APP_USER" &>/dev/null; then
    log_warn "Creating system user: $APP_USER"
    sudo useradd -r -s /bin/bash -d "$APP_HOME" "$APP_USER" || true
else
    log_info "User $APP_USER already exists"
fi

sudo mkdir -p "$APP_HOME"
sudo chown -R "$APP_USER:$APP_USER" "$APP_HOME"

# Create required directories / צור ספריות נדרשות
mkdir -p "$APP_HOME/uploads"
mkdir -p "$APP_HOME/data"
mkdir -p "$APP_HOME/public"
mkdir -p "$APP_HOME/logs"
mkdir -p "$APP_HOME/certs"

log_info "Application directories created"

# Step 4: Copy application files / העתק קבצי היישום
log_info "Step 4: Deploying application files..."
if [ "$DEPLOY_REPO_PATH" != "$APP_HOME" ]; then
    # Copy all files from source to app home, excluding node_modules / העתק קבצים
    rsync -av --exclude node_modules --exclude '.git' --exclude 'logs' --exclude 'certs' \
        "$DEPLOY_REPO_PATH/" "$APP_HOME/" || {
        log_warn "rsync not available, using cp instead"
        cp -r "$DEPLOY_REPO_PATH"/* "$APP_HOME/" 2>/dev/null || true
    }
else
    log_info "Using existing application directory"
fi

cd "$APP_HOME"
log_info "Working directory: $(pwd)"

# Step 5: Set up environment file / הגדר קובץ .env
log_info "Step 5: Setting up environment configuration..."
if [ ! -f "$APP_HOME/.env" ]; then
    if [ -f "$APP_HOME/.env.example" ]; then
        cp "$APP_HOME/.env.example" "$APP_HOME/.env"
        log_info ".env created from .env.example"
    else
        log_warn ".env.example not found, creating basic .env"
        cat > "$APP_HOME/.env" << 'EOF'
NODE_ENV=production
PORT=3000
DOMAIN=example.com
LOG_LEVEL=info
EOF
    fi

    # Update domain in .env / עדכן דומיין ב-.env
    sed -i "s/DOMAIN=example.com/DOMAIN=$DOMAIN/" "$APP_HOME/.env"
else
    log_info ".env already exists, skipping creation"
fi

sudo chown "$APP_USER:$APP_USER" "$APP_HOME/.env"
sudo chmod 600 "$APP_HOME/.env"

# Step 6: Install npm dependencies and Playwright browsers / התקן תלויות
log_info "Step 6: Installing npm dependencies..."
sudo -u "$APP_USER" npm install --production

log_info "Installing better-sqlite3 (native SQLite binding)..."
sudo -u "$APP_USER" npm install --save better-sqlite3

log_info "Installing Playwright browsers..."
sudo -u "$APP_USER" npx playwright install
sudo -u "$APP_USER" npx playwright install-deps

log_info "Dependencies installed successfully"

# Step 6b: Run database migration on first deploy / בצע הסתברויות בהפעלה הראשונה
log_info "Step 6b: Running database migration..."
if [ -f "$APP_HOME/migrate-data.js" ]; then
    log_info "Executing database migration script..."
    sudo -u "$APP_USER" node migrate-data.js || log_warn "Migration script failed (may already be migrated)"
else
    log_warn "migrate-data.js not found, skipping migration"
fi

# Step 7: Set up PM2 / הגדר PM2
log_info "Step 7: Setting up PM2 process manager..."
sudo npm install -g pm2

# Copy ecosystem config if it exists / העתק קובץ תצורה אם קיים
if [ -f "$APP_HOME/ecosystem.config.js" ]; then
    log_info "ecosystem.config.js found, using PM2 configuration"
    sudo -u "$APP_USER" pm2 start ecosystem.config.js --env production
else
    log_warn "ecosystem.config.js not found"
fi

# Set PM2 to start on boot / הגדר PM2 להתחיל ב-boot
sudo pm2 startup systemd -u "$APP_USER" --hp "$APP_HOME"
sudo pm2 save

log_info "PM2 configured"

# Step 8: Install and configure Nginx / התקן והגדר Nginx
log_info "Step 8: Installing and configuring Nginx..."
sudo apt-get install -y nginx

# Create basic Nginx configuration if template not found / צור קובץ תצורה בסיסי
if [ ! -f "$APP_HOME/nginx.conf.template" ]; then
    log_info "Creating default Nginx configuration..."
    cat > "$APP_HOME/nginx.conf.template" << 'NGINXEOF'
upstream ishurtabu {
    server 127.0.0.1:3000;
    keepalive 64;
}

server {
    listen 80;
    server_name {DOMAIN};
    client_max_body_size 50M;

    root {APP_HOME}/public;

    # Serve static files directly
    location ~* \.(jpg|jpeg|png|gif|ico|css|js|svg|woff|woff2|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    # Serve HTML pages
    location ~ ^/(admin|dashboard)$ {
        try_files $uri /index.html =404;
    }

    # Health check endpoint
    location /health {
        proxy_pass http://ishurtabu;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    # API routes
    location /api/ {
        proxy_pass http://ishurtabu;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }

    # SMS routes
    location /sms {
        proxy_pass http://ishurtabu;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    # Default route
    location / {
        try_files $uri $uri/ =404;
    }
}

server {
    listen 443 ssl http2;
    server_name {DOMAIN};
    client_max_body_size 50M;

    ssl_certificate {CERTS_PATH}/fullchain.pem;
    ssl_certificate_key {CERTS_PATH}/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;
    ssl_prefer_server_ciphers on;

    root {APP_HOME}/public;

    # Serve static files directly
    location ~* \.(jpg|jpeg|png|gif|ico|css|js|svg|woff|woff2|ttf|eot)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    # Serve HTML pages
    location ~ ^/(admin|dashboard)$ {
        try_files $uri /index.html =404;
    }

    # API routes
    location /api/ {
        proxy_pass http://ishurtabu;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }

    # SMS routes
    location /sms {
        proxy_pass http://ishurtabu;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    # Default route
    location / {
        try_files $uri $uri/ =404;
    }
}

# Redirect HTTP to HTTPS
server {
    listen 80;
    server_name {DOMAIN};
    return 301 https://$server_name$request_uri;
}
NGINXEOF
    log_info "Default Nginx configuration created"
fi

# Generate Nginx configuration from template / צור קובץ תצורה מ-template
if [ -f "$APP_HOME/nginx.conf.template" ]; then
    log_info "Generating Nginx configuration from template..."

    NGINX_CONF="/etc/nginx/sites-available/$DOMAIN"
    cat "$APP_HOME/nginx.conf.template" | \
        sed "s/{DOMAIN}/$DOMAIN/g" | \
        sed "s/{APP_HOME}/$APP_HOME/g" | \
        sed "s|{CERTS_PATH}|$APP_HOME/certs|g" > "/tmp/nginx_$DOMAIN.conf"

    sudo mv "/tmp/nginx_$DOMAIN.conf" "$NGINX_CONF"
    sudo chmod 644 "$NGINX_CONF"

    # Create symlink to sites-enabled / צור קישור סימבולי
    sudo ln -sf "$NGINX_CONF" "/etc/nginx/sites-enabled/$DOMAIN" || true

    # Test Nginx configuration / בדוק תצורה
    if sudo nginx -t; then
        log_info "Nginx configuration valid"
        sudo systemctl restart nginx
    else
        log_error "Nginx configuration test failed"
        exit 1
    fi
else
    log_warn "nginx.conf.template not found, skipping Nginx setup"
fi

# Step 9: Set up SSL with Let's Encrypt / הגדר SSL
log_info "Step 9: Setting up SSL certificate with Let's Encrypt..."
if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
    log_info "SSL certificate already exists for $DOMAIN"
else
    log_warn "Attempting to obtain SSL certificate..."
    sudo certbot certonly --nginx -d "$DOMAIN" --non-interactive --agree-tos \
        -m "admin@$DOMAIN" --register-unsafely-without-email 2>/dev/null || {
        log_warn "Certbot failed, using self-signed certificate for now"
        sudo mkdir -p "$APP_HOME/certs"
        sudo openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
            -keyout "$APP_HOME/certs/privkey.pem" \
            -out "$APP_HOME/certs/fullchain.pem" \
            -subj "/C=IL/ST=Israel/L=Israel/O=Organization/CN=$DOMAIN"
        log_info "Self-signed certificate created"
    }
fi

# Set up automatic certificate renewal / הגדר חידוש אוטומטי של תעודה
sudo systemctl enable certbot.timer
sudo systemctl start certbot.timer
log_info "Certificate renewal timer configured"

# Step 10: Create systemd service as backup / צור שירות systemd
log_info "Step 10: Creating systemd service (backup to PM2)..."
SYSTEMD_SERVICE="/etc/systemd/system/$APP_NAME.service"
sudo tee "$SYSTEMD_SERVICE" > /dev/null << EOF
[Unit]
Description=$APP_NAME Application
After=network.target

[Service]
Type=simple
User=$APP_USER
WorkingDirectory=$APP_HOME
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=10
StandardOutput=append:$APP_HOME/logs/systemd.log
StandardError=append:$APP_HOME/logs/systemd.log
EnvironmentFile=$APP_HOME/.env

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
log_info "Systemd service created: $SYSTEMD_SERVICE"

# Step 11: Set proper file permissions / הגדר הרשאות קבצים
log_info "Step 11: Setting file permissions..."
sudo chown -R "$APP_USER:$APP_USER" "$APP_HOME"
sudo chmod -R 755 "$APP_HOME"
sudo chmod 600 "$APP_HOME/.env"
sudo chmod -R 755 "$APP_HOME/logs"
sudo chmod -R 755 "$APP_HOME/uploads"
sudo chmod -R 755 "$APP_HOME/data"

log_info "File permissions configured"

# Step 12: Start services / הפעל שירותים
log_info "Step 12: Starting services..."
if sudo pm2 status > /dev/null 2>&1; then
    log_info "Application started via PM2"
    sudo pm2 status
else
    log_warn "PM2 not running, starting systemd service instead"
    sudo systemctl start "$APP_NAME"
    sudo systemctl enable "$APP_NAME"
fi

sudo systemctl restart nginx
sudo systemctl enable nginx

log_info "Nginx configured and started"

# Summary / סיכום
echo ""
echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}Deployment completed successfully!${NC}"
echo -e "${GREEN}========================================${NC}"
echo ""
echo "Domain: $DOMAIN"
echo "Application Home: $APP_HOME"
echo "Application User: $APP_USER"
echo "Node.js Version: $(node -v)"
echo "npm Version: $(npm -v)"
echo ""
echo "Useful commands / פקודות שימושיות:"
echo "  View logs: pm2 logs $APP_NAME"
echo "  Restart app: pm2 restart $APP_NAME"
echo "  Stop app: pm2 stop $APP_NAME"
echo "  Check status: pm2 status"
echo "  Nginx status: sudo systemctl status nginx"
echo "  View Nginx logs: sudo tail -f /var/log/nginx/access.log"
echo ""
echo "Next steps / צעדים הבאים:"
echo "1. Verify application is running: https://$DOMAIN"
echo "2. Check logs: pm2 logs $APP_NAME"
echo "3. Configure firewall rules"
echo "4. Set up monitoring and backups"
echo ""
