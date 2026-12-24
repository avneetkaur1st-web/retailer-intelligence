"""
Retailer Intelligence — Real-World ML Pipeline
Dataset: UCI Machine Learning Repository — Online Retail (ID 352)
Tasks:
  1. Weekly SKU Demand Forecasting (Regression: MAE, RMSE, MAPE, WAPE, sMAPE)
  2. Dead-Stock Risk Classification (Binary Classification: next 4 weeks zero sales)

Strict chronological train/validation/test split (no data leakage).
Exports:
  - ml/artifacts/demand_forecast_model.joblib
  - ml/artifacts/dead_stock_model.joblib
  - ml/artifacts/evaluation_report.json
  - src/ml/models/trainedModels.json (exact weights/trees for in-browser TS inference)
"""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import (
    GradientBoostingClassifier,
    GradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    precision_score,
    recall_score,
    root_mean_squared_error,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parent.parent
DATA_XLSX = ROOT / "ml" / "data" / "Online Retail.xlsx"
ARTIFACTS_DIR = ROOT / "ml" / "artifacts"
TS_MODEL_PATH = ROOT / "src" / "ml" / "models" / "trainedModels.json"

NON_PRODUCT_CODES = {
    "POST",
    "DOT",
    "M",
    "BANK CHARGES",
    "D",
    "CRUK",
    "AMAZONFEE",
    "S",
    "B",
    "C2",
    "PADS",
}

FEATURE_NAMES = [
    "lag_1",
    "lag_2",
    "lag_4",
    "roll_mean_4w",
    "roll_std_4w",
    "roll_max_4w",
    "nonzero_weeks_4w",
    "days_since_last_sale",
    "unit_price",
    "week_sin",
    "week_cos",
]


def load_and_clean_transactions(xlsx_path: Path) -> tuple[pd.DataFrame, dict[str, Any]]:
    raw = pd.read_excel(xlsx_path, engine="openpyxl")
    raw_rows = int(len(raw))
    raw_cols = list(raw.columns)

    df = raw.copy()
    df["InvoiceNo"] = df["InvoiceNo"].astype(str).str.strip()
    df["StockCode"] = df["StockCode"].astype(str).str.strip().str.upper()
    df["InvoiceDate"] = pd.to_datetime(df["InvoiceDate"], errors="coerce")
    df["Quantity"] = pd.to_numeric(df["Quantity"], errors="coerce")
    df["UnitPrice"] = pd.to_numeric(df["UnitPrice"], errors="coerce")

    df = df.dropna(subset=["InvoiceDate", "Quantity", "UnitPrice", "StockCode"])
    df = df[~df["InvoiceNo"].str.startswith("C")]
    df = df[(df["Quantity"] > 0) & (df["UnitPrice"] > 0)]
    df = df[~df["StockCode"].isin(NON_PRODUCT_CODES)]

    stats = {
        "dataset_name": "UCI Machine Learning Repository — Online Retail (ID 352)",
        "source_url": "https://archive.ics.uci.edu/dataset/352/online+retail",
        "raw_transactions": raw_rows,
        "raw_columns": raw_cols,
        "cleaned_transactions": int(len(df)),
        "unique_skus_cleaned": int(df["StockCode"].nunique()),
        "date_min": df["InvoiceDate"].min().strftime("%Y-%m-%d"),
        "date_max": df["InvoiceDate"].max().strftime("%Y-%m-%d"),
    }
    return df, stats


def build_weekly_panel(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    # Monday-anchored weekly buckets
    df = df.copy()
    df["week_start"] = df["InvoiceDate"].dt.to_period("W-SUN").dt.start_time

    # Drop incomplete first and last weeks so every week is a full 7-day period
    all_weeks = sorted(df["week_start"].unique())
    full_weeks = all_weeks[1:-1]
    df = df[df["week_start"].isin(full_weeks)].copy()

    # Aggregate weekly quantity and median unit price per SKU
    weekly_sales = (
        df.groupby(["StockCode", "week_start"], as_index=False)
        .agg(
            qty=("Quantity", "sum"),
            unit_price=("UnitPrice", "median"),
            tx_count=("InvoiceNo", "nunique"),
        )
    )

    # Keep SKUs with at least 4 active weeks so lag/rolling features represent real products
    sku_week_counts = weekly_sales.groupby("StockCode")["week_start"].nunique()
    eligible_skus = sku_week_counts[sku_week_counts >= 4].index
    weekly_sales = weekly_sales[weekly_sales["StockCode"].isin(eligible_skus)].copy()

    # Build complete (SKU, week) grid from each SKU's first observed sale week onward
    first_week_per_sku = weekly_sales.groupby("StockCode")["week_start"].min()
    week_index = pd.DataFrame({"week_start": full_weeks})
    sku_df = first_week_per_sku.reset_index().rename(columns={"week_start": "first_week"})

    grid = sku_df.merge(week_index, how="cross")
    grid = grid[grid["week_start"] >= grid["first_week"]].drop(columns=["first_week"])

    panel = grid.merge(weekly_sales, on=["StockCode", "week_start"], how="left")
    panel["qty"] = panel["qty"].fillna(0.0)
    panel = panel.sort_values(["StockCode", "week_start"]).reset_index(drop=True)

    # Forward-fill known unit_price strictly from past observations (shifted by 1 week later)
    panel["unit_price_ffill"] = panel.groupby("StockCode")["unit_price"].ffill()

    g = panel.groupby("StockCode", sort=False)

    # Strictly past-only features (shifted by >= 1 week)
    panel["lag_1"] = g["qty"].shift(1)
    panel["lag_2"] = g["qty"].shift(2)
    panel["lag_4"] = g["qty"].shift(4)

    shifted_qty = g["qty"].shift(1)
    panel["roll_mean_4w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: s.rolling(4, min_periods=4).mean()
    )
    panel["roll_std_4w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: s.rolling(4, min_periods=4).std(ddof=0)
    )
    panel["roll_max_4w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: s.rolling(4, min_periods=4).max()
    )
    panel["nonzero_weeks_4w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: (s > 0).rolling(4, min_periods=4).sum()
    )

    # Days since last non-zero sale week strictly before week t
    last_sale_week = panel["week_start"].where(panel["qty"] > 0)
    prev_sale_week = last_sale_week.groupby(panel["StockCode"]).ffill().groupby(panel["StockCode"]).shift(1)
    panel["days_since_last_sale"] = (
        (panel["week_start"] - prev_sale_week).dt.days.fillna(365).clip(0, 365)
    )

    # Past-known unit price (from t-1)
    panel["unit_price"] = g["unit_price_ffill"].shift(1)

    # Cyclical seasonality of target week t
    iso_week = panel["week_start"].dt.isocalendar().week.astype(int)
    panel["week_sin"] = np.sin(2.0 * np.pi * iso_week / 52.0)
    panel["week_cos"] = np.cos(2.0 * np.pi * iso_week / 52.0)

    # Forward 4-week total sales [t, t+3] for dead-stock classification (target=1 if 0 sales in next 28d)
    panel["next_4w_qty"] = (
        g["qty"].transform(lambda s: s.rolling(4, min_periods=4).sum().shift(-3))
    )
    panel["is_dead_stock_next_4w"] = (panel["next_4w_qty"] == 0).astype(float)
    panel.loc[panel["next_4w_qty"].isna(), "is_dead_stock_next_4w"] = np.nan

    # Drop warmup rows lacking 4-week history
    panel = panel.dropna(subset=FEATURE_NAMES).reset_index(drop=True)

    panel_stats = {
        "full_weeks_count": int(len(full_weeks)),
        "eligible_skus": int(panel["StockCode"].nunique()),
        "panel_rows_after_warmup": int(len(panel)),
        "zero_demand_share_pct": round(float((panel["qty"] == 0).mean() * 100.0), 2),
    }
    return panel, panel_stats


def eval_regression(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, Any]:
    y_pred_clipped = np.maximum(0.0, y_pred)
    mae = float(mean_absolute_error(y_true, y_pred_clipped))
    rmse = float(root_mean_squared_error(y_true, y_pred_clipped))

    nonzero_mask = y_true > 0
    nonzero_count = int(nonzero_mask.sum())
    zero_count = int((~nonzero_mask).sum())
    if nonzero_count > 0:
        mape_nonzero = float(
            np.mean(np.abs((y_true[nonzero_mask] - y_pred_clipped[nonzero_mask]) / y_true[nonzero_mask])) * 100.0
        )
    else:
        mape_nonzero = float("nan")

    total_actual = float(np.sum(y_true))
    wape = float(np.sum(np.abs(y_true - y_pred_clipped)) / total_actual * 100.0) if total_actual > 0 else float("nan")

    denom = np.abs(y_true) + np.abs(y_pred_clipped)
    smape = float(
        np.mean(np.where(denom > 0, 2.0 * np.abs(y_true - y_pred_clipped) / denom, 0.0)) * 100.0
    )

    return {
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
        "mape_nonzero_pct": round(mape_nonzero, 2),
        "wape_pct": round(wape, 2),
        "smape_pct": round(smape, 2),
        "n_samples": int(len(y_true)),
        "n_nonzero_actuals": nonzero_count,
        "n_zero_actuals_excluded_from_mape": zero_count,
    }


def eval_classification(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, Any]:
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "confusion_matrix": {
            "tn": int(cm[0, 0]),
            "fp": int(cm[0, 1]),
            "fn": int(cm[1, 0]),
            "tp": int(cm[1, 1]),
        },
        "n_samples": int(len(y_true)),
        "positive_rate_pct": round(float(np.mean(y_true) * 100.0), 2),
    }


def export_tree_dict(estimator: Any) -> dict[str, Any]:
    t = estimator.tree_
    return {
        "children_left": [int(x) for x in t.children_left.tolist()],
        "children_right": [int(x) for x in t.children_right.tolist()],
        "feature": [int(x) for x in t.feature.tolist()],
        "threshold": [round(float(x), 6) for x in t.threshold.tolist()],
        "value": [round(float(v), 6) for v in t.value.reshape(-1).tolist()],
    }


def export_model_for_ts(model_name: str, model: Any, task: str) -> dict[str, Any]:
    if isinstance(model, GradientBoostingRegressor):
        init_pred = float(model.init_.predict(np.zeros((1, len(FEATURE_NAMES)))).reshape(-1)[0])
        return {
            "type": "gradient_boosting_regressor",
            "model_name": model_name,
            "learning_rate": float(model.learning_rate),
            "init_prediction": round(init_pred, 6),
            "trees": [export_tree_dict(est[0]) for est in model.estimators_],
        }
    if isinstance(model, GradientBoostingClassifier):
        raw_init = model._raw_predict_init(np.zeros((1, len(FEATURE_NAMES))))
        init_logit = float(raw_init.reshape(-1)[0])
        return {
            "type": "gradient_boosting_classifier",
            "model_name": model_name,
            "learning_rate": float(model.learning_rate),
            "init_logit": round(init_logit, 6),
            "trees": [export_tree_dict(est[0]) for est in model.estimators_],
        }
    if isinstance(model, Pipeline):
        scaler: StandardScaler = model.named_steps["scaler"]
        est = model.named_steps["model"]
        if isinstance(est, Ridge):
            return {
                "type": "linear_regressor",
                "model_name": model_name,
                "mean": [round(float(x), 6) for x in scaler.mean_.tolist()],
                "scale": [round(float(x), 6) for x in scaler.scale_.tolist()],
                "coef": [round(float(x), 6) for x in est.coef_.tolist()],
                "intercept": round(float(est.intercept_), 6),
            }
        if isinstance(est, LogisticRegression):
            return {
                "type": "logistic_classifier",
                "model_name": model_name,
                "mean": [round(float(x), 6) for x in scaler.mean_.tolist()],
                "scale": [round(float(x), 6) for x in scaler.scale_.tolist()],
                "coef": [round(float(x), 6) for x in est.coef_.reshape(-1).tolist()],
                "intercept": round(float(est.intercept_.reshape(-1)[0]), 6),
            }
    if isinstance(model, RandomForestRegressor):
        return {
            "type": "random_forest_regressor",
            "model_name": model_name,
            "trees": [export_tree_dict(est) for est in model.estimators_],
        }
    if isinstance(model, RandomForestClassifier):
        trees = []
        for est in model.estimators_:
            t = est.tree_
            # For binary classifier, store P(class=1) at each node
            vals = t.value[:, 0, :]
            probs = vals[:, 1] / np.maximum(vals.sum(axis=1), 1e-12)
            trees.append({
                "children_left": [int(x) for x in t.children_left.tolist()],
                "children_right": [int(x) for x in t.children_right.tolist()],
                "feature": [int(x) for x in t.feature.tolist()],
                "threshold": [round(float(x), 6) for x in t.threshold.tolist()],
                "value": [round(float(v), 6) for v in probs.tolist()],
            })
        return {
            "type": "random_forest_classifier",
            "model_name": model_name,
            "trees": trees,
        }
    raise ValueError(f"Unsupported model type for TS export: {type(model)} ({task})")


def chronological_split(
    df: pd.DataFrame,
    horizon_weeks: int = 1,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, dict[str, Any]]:
    weeks = sorted(df["week_start"].unique())
    n = len(weeks)
    train_end = int(math.floor(n * 0.70))
    val_end = int(math.floor(n * 0.85))

    val_start_ts = pd.Timestamp(weeks[train_end])
    test_start_ts = pd.Timestamp(weeks[val_end])

    # Each observation at Monday week_start covers a forward label window of
    # horizon_weeks full Mon-Sun weeks: [week_start, week_start + 7*horizon_weeks - 1 days].
    label_span = pd.Timedelta(days=7 * horizon_weeks - 1)

    raw_train_weeks = [pd.Timestamp(w) for w in weeks[:train_end]]
    raw_val_weeks = [pd.Timestamp(w) for w in weeks[train_end:val_end]]
    test_weeks_list = [pd.Timestamp(w) for w in weeks[val_end:]]

    # Purge any observation whose forward-label end date reaches or crosses the next split start.
    train_weeks_list = [w for w in raw_train_weeks if (w + label_span) < val_start_ts]
    purged_train_val = [w for w in raw_train_weeks if (w + label_span) >= val_start_ts]

    val_weeks_list = [w for w in raw_val_weeks if (w + label_span) < test_start_ts]
    purged_val_test = [w for w in raw_val_weeks if (w + label_span) >= test_start_ts]

    # Fail-closed leakage assertions on actual calendar intervals
    assert train_weeks_list and val_weeks_list and test_weeks_list, "Empty split after purging"
    assert (max(train_weeks_list) + label_span) < min(val_weeks_list), "Train label overlaps Validation"
    assert (max(val_weeks_list) + label_span) < min(test_weeks_list), "Validation label overlaps Test"

    train_df = df[df["week_start"].isin(train_weeks_list)].copy()
    val_df = df[df["week_start"].isin(val_weeks_list)].copy()
    test_df = df[df["week_start"].isin(test_weeks_list)].copy()

    split_info: dict[str, Any] = {
        "horizon_weeks": int(horizon_weeks),
        "purge_applied": bool(horizon_weeks > 1),
        "train_weeks": int(len(train_weeks_list)),
        "val_weeks": int(len(val_weeks_list)),
        "test_weeks": int(len(test_weeks_list)),
        "purged_train_val_weeks": [w.strftime("%Y-%m-%d") for w in purged_train_val],
        "purged_val_test_weeks": [w.strftime("%Y-%m-%d") for w in purged_val_test],
        "train_range": [
            min(train_weeks_list).strftime("%Y-%m-%d"),
            max(train_weeks_list).strftime("%Y-%m-%d"),
        ],
        "train_label_end_max": (max(train_weeks_list) + label_span).strftime("%Y-%m-%d"),
        "val_range": [
            min(val_weeks_list).strftime("%Y-%m-%d"),
            max(val_weeks_list).strftime("%Y-%m-%d"),
        ],
        "val_label_end_max": (max(val_weeks_list) + label_span).strftime("%Y-%m-%d"),
        "test_range": [
            min(test_weeks_list).strftime("%Y-%m-%d"),
            max(test_weeks_list).strftime("%Y-%m-%d"),
        ],
        "test_label_end_max": (max(test_weeks_list) + label_span).strftime("%Y-%m-%d"),
        "train_rows": int(len(train_df)),
        "val_rows": int(len(val_df)),
        "test_rows": int(len(test_df)),
        "purged_train_val_rows": int(df["week_start"].isin(purged_train_val).sum()),
        "purged_val_test_rows": int(df["week_start"].isin(purged_val_test).sum()),
    }
    return train_df, val_df, test_df, split_info


def main() -> None:
    if not DATA_XLSX.exists():
        raise FileNotFoundError(f"Missing dataset at {DATA_XLSX}")

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    TS_MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)

    print("[1/5] Loading and cleaning UCI Online Retail dataset...")
    tx_df, dataset_stats = load_and_clean_transactions(DATA_XLSX)
    print(f"      Cleaned {dataset_stats['cleaned_transactions']:,} / {dataset_stats['raw_transactions']:,} rows across {dataset_stats['unique_skus_cleaned']:,} SKUs.")

    print("[2/5] Building chronological weekly SKU panel & past-only features...")
    panel, panel_stats = build_weekly_panel(tx_df)
    print(f"      Panel: {panel_stats['panel_rows_after_warmup']:,} rows, {panel_stats['eligible_skus']:,} SKUs, {panel_stats['full_weeks_count']} full weeks.")

    # ------------------------------------------------------------------
    # TASK 1: Weekly Demand Forecasting (Regression)
    # ------------------------------------------------------------------
    print("[3/5] Training & evaluating Demand Forecasting models...")
    d_train, d_val, d_test, d_split = chronological_split(panel)
    X_tr, y_tr = d_train[FEATURE_NAMES].to_numpy(dtype=np.float64), d_train["qty"].to_numpy(dtype=np.float64)
    X_va, y_va = d_val[FEATURE_NAMES].to_numpy(dtype=np.float64), d_val["qty"].to_numpy(dtype=np.float64)
    X_te, y_te = d_test[FEATURE_NAMES].to_numpy(dtype=np.float64), d_test["qty"].to_numpy(dtype=np.float64)

    demand_results: dict[str, Any] = {}

    # Baseline: 4-week rolling mean (no ML)
    demand_results["baseline_moving_avg_4w"] = {
        "validation": eval_regression(y_va, d_val["roll_mean_4w"].to_numpy(dtype=np.float64)),
        "test": eval_regression(y_te, d_test["roll_mean_4w"].to_numpy(dtype=np.float64)),
    }

    reg_candidates = {
        "ridge_regression": Pipeline([
            ("scaler", StandardScaler()),
            ("model", Ridge(alpha=10.0)),
        ]),
        "gradient_boosting_regressor": GradientBoostingRegressor(
            n_estimators=60,
            max_depth=3,
            learning_rate=0.08,
            subsample=0.8,
            random_state=42,
        ),
        "random_forest_regressor": RandomForestRegressor(
            n_estimators=50,
            max_depth=8,
            min_samples_leaf=15,
            random_state=42,
            n_jobs=-1,
        ),
    }

    trained_regs: dict[str, Any] = {}
    for name, model in reg_candidates.items():
        model.fit(X_tr, y_tr)
        trained_regs[name] = model
        demand_results[name] = {
            "validation": eval_regression(y_va, model.predict(X_va)),
            "test": eval_regression(y_te, model.predict(X_te)),
        }
        v = demand_results[name]["validation"]
        t = demand_results[name]["test"]
        print(f"      {name:28s} | VAL MAE={v['mae']:.2f} RMSE={v['rmse']:.2f} MAPE={v['mape_nonzero_pct']:.1f}% | TEST MAE={t['mae']:.2f} RMSE={t['rmse']:.2f} MAPE={t['mape_nonzero_pct']:.1f}%")

    # Select best ML model by lowest Validation MAE (tie-break RMSE)
    best_reg_name = min(
        reg_candidates.keys(),
        key=lambda n: (demand_results[n]["validation"]["mae"], demand_results[n]["validation"]["rmse"]),
    )
    best_reg_model = trained_regs[best_reg_name]
    joblib.dump(best_reg_model, ARTIFACTS_DIR / "demand_forecast_model.joblib")
    print(f"      -> Selected Demand Forecast model: {best_reg_name}")

    # ------------------------------------------------------------------
    # TASK 2: Dead-Stock Classification (Zero Sales Over Next 4 Weeks)
    # Uses horizon_weeks=4 purge so NO forward-label window overlaps the next split.
    # ------------------------------------------------------------------
    print("[4/5] Training & evaluating Dead-Stock Classification models (purged 4-week horizon)...")
    cls_panel = panel.dropna(subset=["is_dead_stock_next_4w"]).copy()
    c_train, c_val, c_test, c_split = chronological_split(cls_panel, horizon_weeks=4)
    Xc_tr, yc_tr = c_train[FEATURE_NAMES].to_numpy(dtype=np.float64), c_train["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
    Xc_va, yc_va = c_val[FEATURE_NAMES].to_numpy(dtype=np.float64), c_val["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
    Xc_te, yc_te = c_test[FEATURE_NAMES].to_numpy(dtype=np.float64), c_test["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)

    c_split["train_positive_rate_pct"] = round(float(np.mean(yc_tr) * 100.0), 2)
    c_split["val_positive_rate_pct"] = round(float(np.mean(yc_va) * 100.0), 2)
    c_split["test_positive_rate_pct"] = round(float(np.mean(yc_te) * 100.0), 2)

    cls_candidates = {
        "logistic_regression": Pipeline([
            ("scaler", StandardScaler()),
            ("model", LogisticRegression(class_weight="balanced", max_iter=500, random_state=42)),
        ]),
        "gradient_boosting_classifier": GradientBoostingClassifier(
            n_estimators=60,
            max_depth=3,
            learning_rate=0.08,
            subsample=0.8,
            random_state=42,
        ),
        "random_forest_classifier": RandomForestClassifier(
            n_estimators=50,
            max_depth=8,
            min_samples_leaf=15,
            class_weight="balanced",
            random_state=42,
            n_jobs=-1,
        ),
    }

    dead_stock_results: dict[str, Any] = {}
    trained_clfs: dict[str, Any] = {}
    for name, model in cls_candidates.items():
        model.fit(Xc_tr, yc_tr)
        trained_clfs[name] = model
        dead_stock_results[name] = {
            "validation": eval_classification(yc_va, model.predict(Xc_va)),
            "test": eval_classification(yc_te, model.predict(Xc_te)),
        }
        v = dead_stock_results[name]["validation"]
        t = dead_stock_results[name]["test"]
        print(f"      {name:28s} | VAL Acc={v['accuracy']:.4f} F1={v['f1']:.4f} | TEST Acc={t['accuracy']:.4f} P={t['precision']:.4f} R={t['recall']:.4f} F1={t['f1']:.4f}")

    best_clf_name = max(
        cls_candidates.keys(),
        key=lambda n: (dead_stock_results[n]["validation"]["f1"], dead_stock_results[n]["validation"]["accuracy"]),
    )
    best_clf_model = trained_clfs[best_clf_name]
    joblib.dump(best_clf_model, ARTIFACTS_DIR / "dead_stock_model.joblib")
    print(f"      -> Selected Dead-Stock Classifier: {best_clf_name}")

    # ------------------------------------------------------------------
    # Export evaluation report + exact TS inference artifact + golden vectors
    # ------------------------------------------------------------------
    print("[5/5] Exporting artifacts and golden parity vectors...")
    # Pick 8 deterministic test rows spanning zero and high demand for parity tests
    sample_indices = np.linspace(0, len(X_te) - 1, 8, dtype=int)
    golden_vectors = []
    for idx in sample_indices:
        feat = X_te[idx]
        pred_demand = float(max(0.0, best_reg_model.predict(feat.reshape(1, -1))[0]))
        pred_prob = float(best_clf_model.predict_proba(feat.reshape(1, -1))[0, 1])
        golden_vectors.append({
            "features": [round(float(v), 6) for v in feat.tolist()],
            "expected_weekly_demand": round(pred_demand, 6),
            "expected_dead_stock_prob": round(pred_prob, 6),
        })

    # Preserve original unpurged report; write purged evaluation separately with comparison
    orig_report_path = ARTIFACTS_DIR / "evaluation_report.json"
    comparison_vs_original: dict[str, Any] | None = None
    if orig_report_path.exists():
        orig = json.loads(orig_report_path.read_text(encoding="utf-8"))
        orig_cls = orig.get("dead_stock_classification", {})
        orig_models = orig_cls.get("models", {})
        comparison_vs_original = {
            "methodology_change": (
                "Added calendar-interval purging for the 4-week forward dead-stock label "
                "([week_start, week_start + 27 days]). Purged 3 boundary weeks before Validation "
                "(2011-07-18..2011-08-01) and 3 boundary weeks before Test (2011-09-05..2011-09-19) "
                "so max(train_label_end) < min(val_week_start) and max(val_label_end) < min(test_week_start). "
                "The 7-week Test set (2011-09-26..2011-11-07, 22,969 rows) is identical."
            ),
            "original_report_file": "ml/artifacts/evaluation_report.json",
            "original_best_model": orig_cls.get("best_model"),
            "purged_best_model": best_clf_name,
            "per_model_test_comparison": {
                m_name: {
                    "original_test": orig_models.get(m_name, {}).get("test"),
                    "purged_test": dead_stock_results[m_name]["test"],
                }
                for m_name in cls_candidates.keys()
            },
        }

    report = {
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "methodology": "leakage_safe_purged_chronological_split",
        "dataset": {**dataset_stats, **panel_stats},
        "features": FEATURE_NAMES,
        "demand_forecasting": {
            "target": "next_week_units_sold (7-day SKU demand)",
            "split": d_split,
            "best_model": best_reg_name,
            "models": demand_results,
        },
        "dead_stock_classification": {
            "target": "zero_sales_over_next_4_weeks (28-day dead-stock risk)",
            "split": c_split,
            "best_model": best_clf_name,
            "models": dead_stock_results,
        },
        "comparison_vs_original": comparison_vs_original,
    }

    purged_report_path = ARTIFACTS_DIR / "evaluation_report_purged.json"
    purged_report_path.write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )

    ts_bundle = {
        "schema_version": 1,
        "generated_at_utc": report["generated_at_utc"],
        "split_methodology": "purged_chronological_4w_horizon",
        "dataset": {
            "name": dataset_stats["dataset_name"],
            "source_url": dataset_stats["source_url"],
            "cleaned_transactions": dataset_stats["cleaned_transactions"],
            "eligible_skus": panel_stats["eligible_skus"],
            "date_range": [dataset_stats["date_min"], dataset_stats["date_max"]],
        },
        "features": FEATURE_NAMES,
        "demand_model": {
            **export_model_for_ts(best_reg_name, best_reg_model, "regression"),
            "test_metrics": demand_results[best_reg_name]["test"],
            "validation_metrics": demand_results[best_reg_name]["validation"],
        },
        "dead_stock_model": {
            **export_model_for_ts(best_clf_name, best_clf_model, "classification"),
            "test_metrics": dead_stock_results[best_clf_name]["test"],
            "validation_metrics": dead_stock_results[best_clf_name]["validation"],
        },
        "golden_vectors": golden_vectors,
    }

    TS_MODEL_PATH.write_text(
        json.dumps(ts_bundle, separators=(",", ":")), encoding="utf-8"
    )
    print(f"      Saved {TS_MODEL_PATH} ({TS_MODEL_PATH.stat().st_size:,} bytes)")
    print("DONE.")


if __name__ == "__main__":
    main()
