from flask import Flask, request, jsonify
from flask_cors import CORS
import pandas as pd
import numpy as np
import pickle
import requests
import os
from sklearn.ensemble import RandomForestRegressor
from sklearn.preprocessing import LabelEncoder
from google import genai  # Gemini AI SDK

app = Flask(__name__)
CORS(app)

MODEL_PATH = "precip_model.pkl"
CSV_PATH = "weatherHistory.csv"  # Local CSV file

# ---------------- Gemini AI Config ----------------
GEMINI_API_KEY = "AIzaSyCWv2Wc_ngdLrGXa7uo_bp595fdXqJl1G4"  # replace with your real key
client = genai.Client(api_key=GEMINI_API_KEY)

# ---------------- Load Local Dataset ----------------
def load_local_dataset():
    print(f"Loading dataset from {CSV_PATH}...")
    df = pd.read_csv(CSV_PATH)
    print("Dataset loaded. Shape:", df.shape)
    return df

# ---------------- Train ML Model ----------------
def train_model():
    df = load_local_dataset()
    for col in ['Precip Type', 'Temperature (C)', 'Apparent Temperature (C)',
                'Humidity', 'Wind Speed (km/h)', 'Loud Cover', 'Pressure (millibars)']:
        if col in df.columns:
            if df[col].dtype == object:
                df[col] = df[col].fillna('None')
            else:
                df[col] = df[col].fillna(df[col].mean())
        else:
            if col == 'Precip Type':
                df[col] = 'None'
            else:
                df[col] = 0.0

    features = ['Temperature (C)', 'Apparent Temperature (C)', 'Humidity',
                'Wind Speed (km/h)', 'Loud Cover', 'Pressure (millibars)']
    target = 'Precip Type'

    le = LabelEncoder()
    df[target] = le.fit_transform(df[target])

    X = df[features]
    y = df[target]

    model = RandomForestRegressor(n_estimators=100, random_state=42)
    model.fit(X, y)

    with open(MODEL_PATH, 'wb') as f:
        pickle.dump({'model': model, 'le': le}, f)

    return model, le

# ---------------- Load or Train ----------------
if os.path.exists(MODEL_PATH):
    with open(MODEL_PATH, 'rb') as f:
        saved = pickle.load(f)
        model = saved['model']
        le = saved['le']
else:
    print("Training ML model...")
    model, le = train_model()

# ---------------- NASA POWER Fetcher ----------------
def fetch_nasa_power(lat, lon):
    url = (
        f"https://power.larc.nasa.gov/api/temporal/daily/point?"
        f"parameters=T2M,RH2M,WS10M&community=RE&"
        f"latitude={lat}&longitude={lon}&start=20150101&end=20241231&format=JSON"
    )
    try:
        resp = requests.get(url, timeout=10)
        data = resp.json()['properties']['parameter']
        dfs = []
        for param, values in data.items():
            temp_df = pd.DataFrame(list(values.items()), columns=['date', param])
            dfs.append(temp_df)
        df = dfs[0]
        for temp_df in dfs[1:]:
            df = df.merge(temp_df, on='date', how='left')
        df['date'] = pd.to_datetime(df['date'], format='%Y%m%d')
        df['month'] = df['date'].dt.month
        return df
    except Exception as e:
        print("Failed to fetch NASA POWER data:", e)
        return None

# ---------------- Helpers ----------------
def c_to_f(c):
    return c * 9/5 + 32

def summarize_weather(precip_type):
    mapping = {0: "None", 1: "Rain", 2: "Snow"}
    return mapping.get(precip_type, "Moderate")

# ---------------- Gemini Summaries ----------------
def generate_summary_with_gemini(weather_data):
    prompt = f"""
Generate a short, human-readable weather summary based on the following data:
Max Temp: {weather_data['maxTempF']:.1f} °F
Min Temp: {weather_data['minTempF']:.1f} °F
Total Precipitation: {weather_data['totalPrecipIn']:.2f} inches
Probability of Precipitation: {weather_data['probPrecip']}%
Wind Speed: {weather_data['windSpeedMph']:.1f} mph
Air Quality: {weather_data['airQuality']}

Write two sentences describing overall discomfort and expected conditions.
"""
    try:
        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt
        )
        return response.text
    except Exception as e:
        print("Gemini summary error:", e)
        return f"Expect {weather_data['summary'].lower()} conditions with some discomfort possible."

def generate_activities_with_gemini(weather_data):
    prompt = f"""
Suggest 3-5 fun, human-friendly activities that someone could do given this weather:
- Max Temp: {weather_data['maxTempF']:.1f} °F
- Min Temp: {weather_data['minTempF']:.1f} °F
- Precipitation: {weather_data['totalPrecipIn']:.2f} inches
- Probability of Precipitation: {weather_data['probPrecip']}%
- Wind Speed: {weather_data['windSpeedMph']:.1f} mph
- Air Quality Index: {weather_data['airQuality']}
keep it soo short like only 3 lines
"""
    try:
        response = client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt
        )
        return response.text.strip()
    except Exception as e:
        print("Gemini activity error:", e)
        return "🌳 Picnic in the park\n🚶 Go for a walk\n📸 Outdoor photography"

# ---------------- 5-month Temperature Trend ----------------
def get_five_months_window(selected_date):
    months = []
    for offset in [-2, -1, 0, 1, 2]:  # 2 months before, selected month, 2 months after
        month = (selected_date.month + offset - 1) % 12 + 1
        months.append(month)
    return months

def get_temperature_trend(df, selected_date):
    months_window = get_five_months_window(selected_date)
    
    df['month'] = df['date'].dt.month
    
    temps = []
    for m in months_window:
        df_month = df[df['month'] == m]
        if not df_month.empty:
            avg_temp_c = df_month['T2M'].mean()
            temps.append(round(c_to_f(avg_temp_c), 2))
        else:
            temps.append(None)
    
    return temps, months_window

# ---------------- Flask Route ----------------
@app.route("/predict", methods=["POST"])
def predict():
    data = request.get_json()
    lat = data.get("lat")
    lon = data.get("lon")
    date_str = data.get("date")

    if lat is None or lon is None or not date_str:
        return jsonify({"error": "Missing lat, lon, or date"}), 400

    df = fetch_nasa_power(lat, lon)
    if df is None:
        return jsonify({"error": "Failed to fetch NASA POWER data"}), 500

    try:
        requested_date = pd.to_datetime(date_str)
    except Exception as e:
        return jsonify({"error": f"Date processing failed: {e}"}), 500

    # Current day temperature features
    df_date = df[df['date'] == requested_date]
    if df_date.empty:
        month = requested_date.month
        df_month = df[df['month'] == month]
        df_date = pd.DataFrame({
            'T2M': [df_month['T2M'].mean()],
            'RH2M': [df_month['RH2M'].mean()],
            'WS10M': [df_month['WS10M'].mean()]
        })

    temp_c = float(df_date['T2M'].values[0])
    temp_f = round(c_to_f(temp_c), 2)
    humidity = round(float(df_date['RH2M'].values[0]), 2)
    wind_speed = round(float(df_date['WS10M'].values[0]), 2)

    features = np.array([[temp_c, temp_c, humidity, wind_speed, 50.0, 1013.0]])
    precip_pred = model.predict(features)[0]
    precip_class = int(round(precip_pred))
    precip_summary = summarize_weather(precip_class)

    precip_mapping = {0: 0.0, 1: 0.2, 2: 0.6}
    total_precip = precip_mapping.get(precip_class, 0.0)
    total_precip = round(total_precip, 2)
    prob_precip = min(100, int(total_precip * 100))

    # ---------------- 5-month temp trend ----------------
    temp_trend, months_window = get_temperature_trend(df, requested_date)

    response = {
        "maxTempF": temp_f+5,
        "minTempF": temp_f-5,
        "totalPrecipIn": total_precip,
        "probPrecip": prob_precip,
        "windSpeedMph": wind_speed,
        "airQuality": humidity,
        "summary": precip_summary,
        "tempTrend": temp_trend,          # <-- new graph data
        "trendMonths": months_window      # <-- corresponding months
    }

    summary_text = generate_summary_with_gemini(response)
    lines = summary_text.split('. ')
    response["summaryText"] = lines[0] if len(lines) > 0 else "Summary unavailable"
    response["summaryDetails"] = lines[1] if len(lines) > 1 else f"Expect {response['summary'].lower()} conditions."

    response["activitySuggestions"] = generate_activities_with_gemini(response)

    return jsonify(response)

if __name__ == "__main__":
    app.run(port=5001, debug=True)
