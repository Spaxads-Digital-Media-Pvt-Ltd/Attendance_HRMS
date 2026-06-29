# Deploying to AWS (admin.spaxads.co.in + attendance.spaxads.co.in)

Architecture: **one** Ubuntu EC2 instance running the Node backend (port 4000)
behind **Nginx**, which serves the built React app and reverse-proxies
`/api`, `/health`, `/beacon` to the backend. Both subdomains point to the same
server and the same build — the app decides admin vs employee mode from the
hostname. Database stays on **Supabase** (already hosted).

```
admin.spaxads.co.in  ─┐                ┌── Nginx :443 ──► static dist (React)
                      ├─► Elastic IP ──┤
attendance.spaxads.co.in ┘             └── /api,/health,/beacon ──► Node :4000 ──► Supabase
```

Everything below is run from **your Mac terminal** unless it says *(on server)*.

---

## 0. Prerequisites

- AWS account + **AWS CLI** installed and configured (`aws configure` with an IAM
  user that can manage EC2). Check: `aws sts get-caller-identity`.
- You control DNS for **spaxads.co.in** (Route 53 or another registrar).
- Pick a region and set shell variables (reuse this terminal for all steps):

```bash
export REGION=ap-south-1                 # Mumbai; change if you prefer
export AWS_DEFAULT_REGION=$REGION
export DOMAIN=spaxads.co.in
export KEY=attendance-key
```

---

## 1. Create an SSH key pair

```bash
aws ec2 create-key-pair --key-name $KEY \
  --query 'KeyMaterial' --output text > $KEY.pem
chmod 400 $KEY.pem
```

## 2. Create a security group (firewall)

```bash
# Your current public IP, so SSH is locked to you
export MYIP=$(curl -s https://checkip.amazonaws.com)

export SG=$(aws ec2 create-security-group \
  --group-name attendance-sg \
  --description "Attendance app" \
  --query 'GroupId' --output text)

aws ec2 authorize-security-group-ingress --group-id $SG \
  --ip-permissions IpProtocol=tcp,FromPort=22,ToPort=22,IpRanges="[{CidrIp=${MYIP}/32}]"
aws ec2 authorize-security-group-ingress --group-id $SG \
  --protocol tcp --port 80  --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id $SG \
  --protocol tcp --port 443 --cidr 0.0.0.0/0
```

## 3. Launch the EC2 instance (Ubuntu 24.04)

```bash
# Latest Ubuntu 24.04 AMI id from Canonical's public SSM parameter
export AMI=$(aws ssm get-parameters \
  --names /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id \
  --query 'Parameters[0].Value' --output text)

export IID=$(aws ec2 run-instances \
  --image-id $AMI \
  --instance-type t3.small \
  --key-name $KEY \
  --security-group-ids $SG \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=attendance}]' \
  --query 'Instances[0].InstanceId' --output text)

echo "Instance: $IID"
```

> `t3.small` (~2 GB RAM) builds the frontend comfortably. The free-tier
> `t2.micro`/`t3.micro` (1 GB) can run it, but add a swap file before building
> (see Appendix A) or build locally and copy only `dist`.

## 4. Give it a fixed (Elastic) IP

```bash
export ALLOC=$(aws ec2 allocate-address --domain vpc --query 'AllocationId' --output text)
aws ec2 wait instance-running --instance-ids $IID
aws ec2 associate-address --instance-id $IID --allocation-id $ALLOC
export EIP=$(aws ec2 describe-addresses --allocation-ids $ALLOC \
  --query 'Addresses[0].PublicIp' --output text)
echo "Server IP: $EIP"
```

## 5. Point DNS at the server

Create two **A records** → `$EIP`:

- `admin.spaxads.co.in`      → `$EIP`
- `attendance.spaxads.co.in` → `$EIP`

**If your domain is on Route 53** (replace `ZONEID`):

```bash
export ZONEID=$(aws route53 list-hosted-zones-by-name \
  --dns-name $DOMAIN --query 'HostedZones[0].Id' --output text | cut -d/ -f3)

cat > /tmp/dns.json <<JSON
{ "Changes": [
  {"Action":"UPSERT","ResourceRecordSet":{"Name":"admin.$DOMAIN","Type":"A","TTL":300,"ResourceRecords":[{"Value":"$EIP"}]}},
  {"Action":"UPSERT","ResourceRecordSet":{"Name":"attendance.$DOMAIN","Type":"A","TTL":300,"ResourceRecords":[{"Value":"$EIP"}]}}
]}
JSON
aws route53 change-resource-record-sets --hosted-zone-id $ZONEID --change-batch file:///tmp/dns.json
```

**If it's on another registrar** (GoDaddy, Namecheap, etc.): add the two A
records in their DNS panel manually. Verify with:

```bash
dig +short admin.$DOMAIN
dig +short attendance.$DOMAIN     # both should print $EIP (may take a few minutes)
```

## 6. Copy the project to the server

From your Mac (no git repo needed):

```bash
rsync -avz -e "ssh -i $KEY.pem" \
  --exclude node_modules --exclude dist --exclude '.env' \
  /Users/adarshpandey/Desktop/Attendance/ \
  ubuntu@$EIP:/home/ubuntu/attendance/
```

## 7. Install the runtime *(on server)*

```bash
ssh -i $KEY.pem ubuntu@$EIP
```

Then on the server:

```bash
sudo apt update
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs nginx
sudo npm install -g pm2
```

## 8. Configure & start the backend *(on server)*

```bash
cd ~/attendance/backend
nano .env
```

Paste (fill in your real Supabase values; generate a strong JWT secret):

```env
PORT=4000
# Same-origin via Nginx, but list both just in case:
CORS_ORIGIN=https://admin.spaxads.co.in,https://attendance.spaxads.co.in

JWT_SECRET=PASTE_A_LONG_RANDOM_STRING
JWT_EXPIRES_IN=12h

SUPABASE_URL=https://phqepmamttuguehbwkrx.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY

# Behind Nginx -> read the real client IP from X-Forwarded-For:
TRUST_PROXY=true

# API is configured in the admin panel, so real calls are made:
PAYROLL_STUB_MODE=false
```

(Generate a secret locally with: `openssl rand -hex 32`.)

```bash
npm install --omit=dev
pm2 start src/index.js --name attendance-api
pm2 save
pm2 startup    # run the sudo command it prints, so it survives reboots
```

Check: `curl -s localhost:4000/health` → `{"ok":true,...}`.

## 9. Build the frontend & hand it to Nginx *(on server)*

```bash
cd ~/attendance/frontend
npm install
npm run build
sudo mkdir -p /var/www/attendance
sudo rm -rf /var/www/attendance/*
sudo cp -r dist/* /var/www/attendance/
```

## 10. Nginx site (both subdomains, one block) *(on server)*

```bash
sudo nano /etc/nginx/sites-available/attendance
```

Paste:

```nginx
server {
    listen 80;
    server_name admin.spaxads.co.in attendance.spaxads.co.in;

    root /var/www/attendance;
    index index.html;

    # SPA routing
    location / {
        try_files $uri /index.html;
    }

    # Backend (real client IP forwarded for the office-IP rule)
    location ~ ^/(api|health|beacon) {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable it:

```bash
sudo ln -s /etc/nginx/sites-available/attendance /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

At this point `http://admin.spaxads.co.in` should load (not yet HTTPS).

## 11. HTTPS (free Let's Encrypt cert for both names) *(on server)*

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx \
  -d admin.spaxads.co.in -d attendance.spaxads.co.in \
  --redirect -m you@example.com --agree-tos --no-eff-email
```

Certbot edits the Nginx block to listen on 443 and auto-redirects HTTP→HTTPS.
Renewal is automatic (test with `sudo certbot renew --dry-run`).

## 12. Database migrations (one-time, in Supabase SQL editor)

Make sure these have all been run on your Supabase project:

- `db/schema.sql` (base tables) — if starting fresh
- `db/migration_add_wfh.sql`
- `db/migration_must_change_password.sql`
- `db/migration_office_beacon.sql`

## 13. Create the admin & configure *(on server)*

```bash
cd ~/attendance/backend
node src/scripts/seedAdmin.js "Admin" admin@spaxads.com ADM001 'a-strong-password'
```

Then open **https://admin.spaxads.co.in**, log in, and in **Settings**:

- API Key + Check-In/Check-Out URLs (Bharat Payroll)
- Allowed Office IP (your static `182.69.178.253`) and/or enable the Office Beacon
- Add employees (they set their own password on first login)

Employees use **https://attendance.spaxads.co.in**.

---

## Redeploying after code changes

From your Mac:

```bash
rsync -avz -e "ssh -i $KEY.pem" --exclude node_modules --exclude dist --exclude '.env' \
  /Users/adarshpandey/Desktop/Attendance/ ubuntu@$EIP:/home/ubuntu/attendance/
```

On the server:

```bash
cd ~/attendance/backend && npm install --omit=dev && pm2 restart attendance-api
cd ~/attendance/frontend && npm install && npm run build && \
  sudo rm -rf /var/www/attendance/* && sudo cp -r dist/* /var/www/attendance/
```

---

## Appendix A — swap (only if using a 1 GB t2.micro/t3.micro)

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Appendix B — handy checks

```bash
pm2 logs attendance-api        # backend logs
pm2 status
sudo tail -f /var/log/nginx/error.log
curl -s https://admin.spaxads.co.in/health
```

## Notes

- The office-IP rule uses `X-Forwarded-For` (Nginx sets it; `TRUST_PROXY=true`),
  so it sees employees' real public IPs.
- The Office Beacon page is at `https://admin.spaxads.co.in/beacon?token=...`
  (or the attendance subdomain) — both proxy `/beacon` to the backend.
- Keep `$KEY.pem`, the `.env`, and the beacon token private. `.env` is never
  copied by the rsync commands (it's excluded) — you create it on the server.
