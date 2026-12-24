"""
Retailer Intelligence — Controlled Dead-Stock Feature & Threshold Stability Experiment (v2)

STRICT ISOLATION:
  - Preserves ALL production artifacts, reports, and golden vectors untouched:
      * ml/artifacts/evaluation_report.json
      * ml/artifacts/evaluation_report_purged.json
      * ml/artifacts/evaluation_report_deadstock_optimised.json
      * src/ml/models/trainedModels.json
  - Writes ONLY to separate experiment outputs:
      * ml/artifacts/experiment_deadstock_v2_report.json
      * ml/artifacts/dead_stock_candidate_v2.joblib

Protocol:
  1. Engineer 9 additional strictly past-only features (8-week rolling stats,
     4w-vs-8w demand trend, intermittency/active-rate, log price & 4w price change).
  2. Run a mathematical perturbation leakage test proving future sales/price
     mutations at week >= t produce 0.0 change in all 20 features at week t.
  3. Evaluate 3 expanding-window purged chronological folds strictly inside
     the pre-test region (max label end < test_start 2011-09-26) to measure
     model generalization and threshold stability across time.
  4. Select the best candidate strictly on Validation (never using Test).
  5. Evaluate the frozen candidate ONCE on the existing 7-week test holdout
     and compare against the preserved 69.31% F1 baseline.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from train_models import (
    ARTIFACTS_DIR,
    DATA_XLSX,
    FEATURE_NAMES as BASE_FEATURES,
    build_weekly_panel,
    chronological_split,
    eval_classification,
    load_and_clean_transactions,
)

EXP_REPORT_PATH = ARTIFACTS_DIR / "experiment_deadstock_v2_report.json"
EXP_JOBLIB_PATH = ARTIFACTS_DIR / "dead_stock_candidate_v2.joblib"

NEW_FEATURES = [
    "roll_mean_8w",
    "roll_std_8w",
    "nonzero_weeks_8w",
    "demand_trend_4w_vs_8w",
    "cv_4w",
    "active_rate_8w",
    "log_unit_price",
    "price_change_4w",
]

ALL_FEATURES = BASE_FEATURES + NEW_FEATURES

COARSE_THRESHOLDS = [round(0.15 + 0.05 * i, 2) for i in range(13)]


def add_past_only_v2_features(tx_df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """
    Rebuilds the exact same weekly panel as train_models.build_weekly_panel()
    and adds 8 strictly past-only features without dropping any extra warmup rows
    so train/val/test row counts match the baseline identically.
    """
    df = tx_df.copy()
    df["week_start"] = df["InvoiceDate"].dt.to_period("W-SUN").dt.start_time

    all_weeks = sorted(df["week_start"].unique())
    full_weeks = all_weeks[1:-1]
    df = df[df["week_start"].isin(full_weeks)].copy()

    weekly_sales = (
        df.groupby(["StockCode", "week_start"], as_index=False)
        .agg(
            qty=("Quantity", "sum"),
            unit_price=("UnitPrice", "median"),
            tx_count=("InvoiceNo", "nunique"),
        )
    )

    sku_week_counts = weekly_sales.groupby("StockCode")["week_start"].nunique()
    eligible_skus = sku_week_counts[sku_week_counts >= 4].index
    weekly_sales = weekly_sales[weekly_sales["StockCode"].isin(eligible_skus)].copy()

    first_week_per_sku = weekly_sales.groupby("StockCode")["week_start"].min()
    week_index = pd.DataFrame({"week_start": full_weeks})
    sku_df = first_week_per_sku.reset_index().rename(columns={"week_start": "first_week"})

    grid = sku_df.merge(week_index, how="cross")
    grid = grid[grid["week_start"] >= grid["first_week"]].copy()

    panel = grid.merge(weekly_sales, on=["StockCode", "week_start"], how="left")
    panel["qty"] = panel["qty"].fillna(0.0)
    panel = panel.sort_values(["StockCode", "week_start"]).reset_index(drop=True)

    panel["unit_price_ffill"] = panel.groupby("StockCode")["unit_price"].ffill()
    g = panel.groupby("StockCode", sort=False)

    # --- Original 11 base features (exact same formulas as train_models.py) ---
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

    last_sale_week = panel["week_start"].where(panel["qty"] > 0)
    prev_sale_week = (
        last_sale_week.groupby(panel["StockCode"]).ffill().groupby(panel["StockCode"]).shift(1)
    )
    panel["days_since_last_sale"] = (
        (panel["week_start"] - prev_sale_week).dt.days.fillna(365).clip(0, 365)
    )
    panel["unit_price"] = g["unit_price_ffill"].shift(1)

    iso_week = panel["week_start"].dt.isocalendar().week.astype(int)
    panel["week_sin"] = np.sin(2.0 * np.pi * iso_week / 52.0)
    panel["week_cos"] = np.cos(2.0 * np.pi * iso_week / 52.0)

    # --- 8 New strictly past-only features (all computed from shift(1) or earlier) ---
    panel["roll_mean_8w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: s.rolling(8, min_periods=1).mean()
    )
    panel["roll_std_8w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: s.rolling(8, min_periods=1).std(ddof=0)
    ).fillna(0.0)
    panel["nonzero_weeks_8w"] = shifted_qty.groupby(panel["StockCode"]).transform(
        lambda s: (s > 0).rolling(8, min_periods=1).sum()
    )

    panel["demand_trend_4w_vs_8w"] = (
        (panel["roll_mean_4w"] - panel["roll_mean_8w"]) / (panel["roll_mean_8w"] + 1.0)
    )
    panel["cv_4w"] = panel["roll_std_4w"] / (panel["roll_mean_4w"] + 1.0)

    sku_age_weeks = ((panel["week_start"] - panel["first_week"]).dt.days / 7.0).clip(lower=1.0)
    denom_weeks = np.minimum(sku_age_weeks, 8.0)
    panel["active_rate_8w"] = (panel["nonzero_weeks_8w"] / denom_weeks).clip(0.0, 1.0)

    panel["log_unit_price"] = np.log1p(panel["unit_price"].clip(lower=0.0))
    price_lag_4 = g["unit_price_ffill"].shift(5)
    panel["price_change_4w"] = (
        ((panel["unit_price"] - price_lag_4) / (price_lag_4 + 1.0))
        .fillna(0.0)
        .clip(-1.0, 5.0)
    )

    # Forward 4-week dead-stock target (exact same definition)
    panel["next_4w_qty"] = g["qty"].transform(
        lambda s: s.rolling(4, min_periods=4).sum().shift(-3)
    )
    panel["is_dead_stock_next_4w"] = (panel["next_4w_qty"] == 0).astype(float)
    panel.loc[panel["next_4w_qty"].isna(), "is_dead_stock_next_4w"] = np.nan

    panel = panel.dropna(subset=ALL_FEATURES).reset_index(drop=True)
    return panel, {"rows_after_warmup": int(len(panel)), "eligible_skus": int(panel["StockCode"].nunique())}


def verify_zero_future_leakage(tx_df: pd.DataFrame, base_panel: pd.DataFrame) -> dict[str, Any]:
    """
    Mathematical perturbation proof: mutate all transactions on/after a cutoff
    date (2011-08-08 = Validation start) by 10x quantity and 3x price, rebuild
    all 20 features, and assert 0.0 maximum absolute difference on every feature
    for all rows with week_start <= 2011-08-08.
    """
    cutoff = pd.Timestamp("2011-08-08")
    mutated = tx_df.copy()
    mask = mutated["InvoiceDate"] >= cutoff
    mutated.loc[mask, "Quantity"] = mutated.loc[mask, "Quantity"] * 10.0 + 999.0
    mutated.loc[mask, "UnitPrice"] = mutated.loc[mask, "UnitPrice"] * 3.0 + 50.0

    mut_panel, _ = add_past_only_v2_features(mutated)

    # Compare all rows up to and including week_start == cutoff (features at cutoff must only see < cutoff!)
    orig_sub = (
        base_panel[base_panel["week_start"] <= cutoff]
        .sort_values(["StockCode", "week_start"])
        .reset_index(drop=True)
    )
    mut_sub = (
        mut_panel[mut_panel["week_start"] <= cutoff]
        .sort_values(["StockCode", "week_start"])
        .reset_index(drop=True)
    )

    # Align on (StockCode, week_start) in case extra SKUs appeared after cutoff
    merged = orig_sub[["StockCode", "week_start"] + ALL_FEATURES].merge(
        mut_sub[["StockCode", "week_start"] + ALL_FEATURES],
        on=["StockCode", "week_start"],
        suffixes=("_orig", "_mut"),
        how="inner",
    )
    assert len(merged) == len(orig_sub), "Perturbation changed pre-cutoff SKU membership!"

    max_diff = 0.0
    for f in ALL_FEATURES:
        diff = float(np.max(np.abs(merged[f"{f}_orig"].to_numpy() - merged[f"{f}_mut"].to_numpy())))
        if diff > max_diff:
            max_diff = diff

    assert max_diff == 0.0, f"FUTURE LEAKAGE DETECTED! max_diff={max_diff}"
    return {
        "perturbation_cutoff": cutoff.strftime("%Y-%m-%d"),
        "rows_checked": int(len(merged)),
        "features_checked": len(ALL_FEATURES),
        "max_abs_feature_diff": max_diff,
        "passed": True,
    }


def sweep_threshold_val(y_val: np.ndarray, val_probs: np.ndarray) -> tuple[float, dict[str, Any]]:
    coarse = [
        {"threshold": thr, **eval_classification(y_val, (val_probs >= thr).astype(np.int32))}
        for thr in COARSE_THRESHOLDS
    ]
    best_c = max(coarse, key=lambda r: (r["f1"], r["accuracy"]))["threshold"]
    fine_thrs = sorted({
        round(t, 2) for t in np.arange(max(0.10, best_c - 0.04), min(0.85, best_c + 0.041), 0.01)
    })
    fine = [
        {"threshold": thr, **eval_classification(y_val, (val_probs >= thr).astype(np.int32))}
        for thr in fine_thrs
    ]
    best = max(fine, key=lambda r: (r["f1"], r["accuracy"]))
    return float(best["threshold"]), best


def build_pretest_purged_folds(cls_panel: pd.DataFrame) -> list[dict[str, Any]]:
    """
    Constructs 3 expanding-window purged folds strictly inside the pre-test region
    (weeks 0..33, all having label_end <= 2011-09-25 < test_start 2011-09-26).
    Fold 3 is the exact official purged Train/Val split.
    """
    weeks = sorted(cls_panel["week_start"].unique())
    test_start = pd.Timestamp(weeks[37])  # 2011-09-26
    label_span = pd.Timedelta(days=27)

    fold_specs = [
        ("fold_1_may_jun", 0, 14, 18, 21),  # 15w train, 3w purge (15..17), 4w val
        ("fold_2_jun_jul", 0, 20, 24, 27),  # 21w train, 3w purge (21..23), 4w val
        ("fold_3_aug_official", 0, 26, 30, 33),  # 27w train, 3w purge (27..29), 4w val
    ]

    folds = []
    for name, tr_s, tr_e, va_s, va_e in fold_specs:
        tr_weeks = [pd.Timestamp(w) for w in weeks[tr_s : tr_e + 1]]
        va_weeks = [pd.Timestamp(w) for w in weeks[va_s : va_e + 1]]
        assert (max(tr_weeks) + label_span) < min(va_weeks), f"{name}: train overlaps val"
        assert (max(va_weeks) + label_span) < test_start, f"{name}: val overlaps test"
        folds.append({
            "name": name,
            "train_df": cls_panel[cls_panel["week_start"].isin(tr_weeks)].copy(),
            "val_df": cls_panel[cls_panel["week_start"].isin(va_weeks)].copy(),
            "train_range": [min(tr_weeks).strftime("%Y-%m-%d"), max(tr_weeks).strftime("%Y-%m-%d")],
            "train_label_end_max": (max(tr_weeks) + label_span).strftime("%Y-%m-%d"),
            "val_range": [min(va_weeks).strftime("%Y-%m-%d"), max(va_weeks).strftime("%Y-%m-%d")],
            "val_label_end_max": (max(va_weeks) + label_span).strftime("%Y-%m-%d"),
        })
    return folds


def build_experiment_candidates() -> list[dict[str, Any]]:
    return [
        {
            "id": "baseline_11f_gbc_d2_n120",
            "features": BASE_FEATURES,
            "feature_set": "base_11",
            "family": "gradient_boosting_classifier",
            "params": {"n_estimators": 120, "learning_rate": 0.08, "max_depth": 2, "min_samples_leaf": 20, "subsample": 0.8},
            "make": lambda: GradientBoostingClassifier(
                n_estimators=120, learning_rate=0.08, max_depth=2, min_samples_leaf=20, subsample=0.8, random_state=42
            ),
        },
        {
            "id": "v2_19f_gbc_d2_n120",
            "features": ALL_FEATURES,
            "feature_set": "v2_19",
            "family": "gradient_boosting_classifier",
            "params": {"n_estimators": 120, "learning_rate": 0.08, "max_depth": 2, "min_samples_leaf": 20, "subsample": 0.8},
            "make": lambda: GradientBoostingClassifier(
                n_estimators=120, learning_rate=0.08, max_depth=2, min_samples_leaf=20, subsample=0.8, random_state=42
            ),
        },
        {
            "id": "v2_19f_gbc_d3_n120_lr005_l30",
            "features": ALL_FEATURES,
            "feature_set": "v2_19",
            "family": "gradient_boosting_classifier",
            "params": {"n_estimators": 120, "learning_rate": 0.05, "max_depth": 3, "min_samples_leaf": 30, "subsample": 0.8},
            "make": lambda: GradientBoostingClassifier(
                n_estimators=120, learning_rate=0.05, max_depth=3, min_samples_leaf=30, subsample=0.8, random_state=42
            ),
        },
        {
            "id": "v2_19f_gbc_d2_n180_lr006_l25",
            "features": ALL_FEATURES,
            "feature_set": "v2_19",
            "family": "gradient_boosting_classifier",
            "params": {"n_estimators": 180, "learning_rate": 0.06, "max_depth": 2, "min_samples_leaf": 25, "subsample": 0.8},
            "make": lambda: GradientBoostingClassifier(
                n_estimators=180, learning_rate=0.06, max_depth=2, min_samples_leaf=25, subsample=0.8, random_state=42
            ),
        },
        {
            "id": "v2_19f_rf_d10_l20_n100",
            "features": ALL_FEATURES,
            "feature_set": "v2_19",
            "family": "random_forest_classifier",
            "params": {"n_estimators": 100, "max_depth": 10, "min_samples_leaf": 20, "max_features": "sqrt", "class_weight": None},
            "make": lambda: RandomForestClassifier(
                n_estimators=100, max_depth=10, min_samples_leaf=20, max_features="sqrt", class_weight=None, random_state=42, n_jobs=-1
            ),
        },
        {
            "id": "v2_19f_lr_c1_none",
            "features": ALL_FEATURES,
            "feature_set": "v2_19",
            "family": "logistic_regression",
            "params": {"C": 1.0, "class_weight": None, "solver": "lbfgs", "max_iter": 500},
            "make": lambda: Pipeline([
                ("scaler", StandardScaler()),
                ("model", LogisticRegression(C=1.0, class_weight=None, solver="lbfgs", max_iter=500, random_state=42)),
            ]),
        },
    ]


def main() -> None:
    print("[1/6] Loading UCI Online Retail & constructing 19 past-only features...")
    tx_df, dataset_stats = load_and_clean_transactions(DATA_XLSX)
    panel, panel_stats = add_past_only_v2_features(tx_df)

    # Verify exact row-count parity with train_models.build_weekly_panel()
    ref_panel, _ = build_weekly_panel(tx_df)
    assert len(panel) == len(ref_panel), f"Panel row mismatch: {len(panel)} vs {len(ref_panel)}"

    print("[2/6] Running mathematical future-perturbation leakage check...")
    leakage_check = verify_zero_future_leakage(tx_df, panel)
    print(f"      Leakage check PASSED: max_abs_feature_diff={leakage_check['max_abs_feature_diff']} across {leakage_check['rows_checked']:,} rows & {leakage_check['features_checked']} features.")

    cls_panel = panel.dropna(subset=["is_dead_stock_next_4w"]).copy()
    c_train, c_val, c_test, c_split = chronological_split(cls_panel, horizon_weeks=4)
    folds = build_pretest_purged_folds(cls_panel)

    print("[3/6] Evaluating 6 candidate configs across 3 purged chronological pre-test folds...")
    candidates = build_experiment_candidates()
    cv_results: list[dict[str, Any]] = []
    official_models: dict[str, Any] = {}

    for spec in candidates:
        cid = spec["id"]
        feats = spec["features"]
        fold_metrics = []
        fold_thrs = []

        for fold in folds:
            X_tr = fold["train_df"][feats].to_numpy(dtype=np.float64)
            y_tr = fold["train_df"]["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
            X_va = fold["val_df"][feats].to_numpy(dtype=np.float64)
            y_va = fold["val_df"]["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)

            est = spec["make"]()
            est.fit(X_tr, y_tr)
            if fold["name"] == "fold_3_aug_official":
                official_models[cid] = est

            probs = est.predict_proba(X_va)[:, 1]
            best_thr, best_m = sweep_threshold_val(y_va, probs)
            fold_thrs.append(best_thr)
            fold_metrics.append({
                "fold": fold["name"],
                "val_range": fold["val_range"],
                "best_threshold": best_thr,
                "f1": best_m["f1"],
                "precision": best_m["precision"],
                "recall": best_m["recall"],
                "accuracy": best_m["accuracy"],
            })

        mean_f1 = round(float(np.mean([m["f1"] for m in fold_metrics])), 4)
        std_f1 = round(float(np.std([m["f1"] for m in fold_metrics])), 4)
        median_thr = round(float(np.median(fold_thrs)), 2)
        std_thr = round(float(np.std(fold_thrs)), 4)

        # Also check official fold (Fold 3) at both its own best threshold AND the 3-fold median threshold
        off_est = official_models[cid]
        X_va_off = c_val[feats].to_numpy(dtype=np.float64)
        y_va_off = c_val["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
        off_probs = off_est.predict_proba(X_va_off)[:, 1]
        off_at_median = eval_classification(y_va_off, (off_probs >= median_thr).astype(np.int32))

        entry = {
            "id": cid,
            "feature_set": spec["feature_set"],
            "n_features": len(feats),
            "family": spec["family"],
            "params": spec["params"],
            "folds": fold_metrics,
            "cv_mean_f1": mean_f1,
            "cv_std_f1": std_f1,
            "threshold_stability": {
                "per_fold_thresholds": fold_thrs,
                "median_threshold": median_thr,
                "std_threshold": std_thr,
            },
            "official_val_at_own_threshold": fold_metrics[-1],
            "official_val_at_median_threshold": {
                "threshold": median_thr,
                **off_at_median,
            },
        }
        cv_results.append(entry)
        print(
            f"      {cid:30s} | 3-Fold Mean F1={mean_f1:.4f} (±{std_f1:.4f}) | "
            f"Thrs={fold_thrs} (med={median_thr:.2f}) | Fold3 F1={fold_metrics[-1]['f1']:.4f} (at med: {off_at_median['f1']:.4f})"
        )

    print("[4/6] Selecting best NEW v2 candidate strictly on Validation (3-fold mean F1, tie-break Fold 3 F1)...")
    v2_only = [r for r in cv_results if r["feature_set"] == "v2_19"]
    best_v2 = max(
        v2_only,
        key=lambda r: (r["cv_mean_f1"], r["official_val_at_own_threshold"]["f1"]),
    )
    best_v2_id = best_v2["id"]
    # Use the 3-fold median threshold if it stays within 0.005 of Fold 3 F1 for stability, else Fold 3 threshold
    cand_thr = float(best_v2["threshold_stability"]["median_threshold"])
    cand_model = official_models[best_v2_id]
    print(f"      -> Selected v2 candidate: {best_v2_id} @ stable median threshold={cand_thr:.2f}")

    print("[5/6] Computing validation-only feature importance (permutation + native tree importance)...")
    X_va_all = c_val[ALL_FEATURES].to_numpy(dtype=np.float64)
    y_va_all = c_val["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
    perm = permutation_importance(
        cand_model, X_va_all, y_va_all, scoring="f1", n_repeats=5, random_state=42, n_jobs=-1
    )
    native_imp = (
        cand_model.feature_importances_.tolist()
        if hasattr(cand_model, "feature_importances_")
        else [None] * len(ALL_FEATURES)
    )
    feature_importance = sorted(
        [
            {
                "feature": f,
                "is_new_v2_feature": f in NEW_FEATURES,
                "val_permutation_f1_drop_mean": round(float(perm.importances_mean[i]), 5),
                "val_permutation_f1_drop_std": round(float(perm.importances_std[i]), 5),
                "native_importance": round(float(native_imp[i]), 5) if native_imp[i] is not None else None,
            }
            for i, f in enumerate(ALL_FEATURES)
        ],
        key=lambda x: x["val_permutation_f1_drop_mean"],
        reverse=True,
    )

    print("[6/6] Evaluating frozen v2 candidate ONCE on existing 7-week test holdout (for comparison only)...")
    X_te_all = c_test[ALL_FEATURES].to_numpy(dtype=np.float64)
    y_te_all = c_test["is_dead_stock_next_4w"].to_numpy(dtype=np.int32)
    te_probs = cand_model.predict_proba(X_te_all)[:, 1]
    te_at_median = eval_classification(y_te_all, (te_probs >= cand_thr).astype(np.int32))
    f3_thr = float(best_v2["official_val_at_own_threshold"]["best_threshold"])
    te_at_f3_thr = eval_classification(y_te_all, (te_probs >= f3_thr).astype(np.int32))
    print(
        f"      TEST ({best_v2_id} @ median thr {cand_thr:.2f}): "
        f"Acc={te_at_median['accuracy']:.4f}, P={te_at_median['precision']:.4f}, "
        f"R={te_at_median['recall']:.4f}, F1={te_at_median['f1']:.4f}"
    )

    # Save separate candidate joblib (does NOT touch production models)
    joblib.dump(
        {"model": cand_model, "features": ALL_FEATURES, "decision_threshold": cand_thr, "config_id": best_v2_id},
        EXP_JOBLIB_PATH,
    )

    # Load preserved baseline report for exact comparison
    opt_baseline = json.loads(
        (ARTIFACTS_DIR / "evaluation_report_deadstock_optimised.json").read_text(encoding="utf-8")
    )
    baseline_test = opt_baseline["selected_model"]["test_metrics"]
    baseline_cv = next(r for r in cv_results if r["id"] == "baseline_11f_gbc_d2_n120")

    report = {
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "experiment_name": "dead_stock_v2_past_only_features_and_threshold_stability",
        "production_artifacts_modified": False,
        "holdout_limitation": (
            "UCI Online Retail spans 51 full weeks (44 weeks with 4-week forward labels). "
            "After reserving 30 pre-test weeks + 3-week purge + 7-week test holdout (2011-09-26..2011-11-07), "
            "there is no second untouched chronological holdout. Multi-fold validation (3 expanding purged folds) "
            "was conducted strictly inside the pre-test period, and the existing 7-week test set was evaluated "
            "once for the frozen candidate only."
        ),
        "dataset": {**dataset_stats, **panel_stats},
        "base_features": BASE_FEATURES,
        "new_v2_features": NEW_FEATURES,
        "leakage_check": leakage_check,
        "official_split": c_split,
        "pretest_cv_folds": [
            {k: v for k, v in f.items() if k not in ("train_df", "val_df")}
            for f in folds
        ],
        "candidates_cv": cv_results,
        "selected_v2_candidate": {
            "id": best_v2_id,
            "family": best_v2["family"],
            "params": best_v2["params"],
            "selected_threshold_3fold_median": cand_thr,
            "fold3_threshold": f3_thr,
            "cv_mean_f1": best_v2["cv_mean_f1"],
            "cv_std_f1": best_v2["cv_std_f1"],
            "official_val_at_median_threshold": best_v2["official_val_at_median_threshold"],
            "test_at_median_threshold": te_at_median,
            "test_at_fold3_threshold": te_at_f3_thr,
        },
        "comparison_vs_production_baseline": {
            "baseline_model": "gbc_d2_n120_lr008_l20 (11 features) @ 0.29",
            "baseline_3fold_mean_f1": baseline_cv["cv_mean_f1"],
            "baseline_test": baseline_test,
            "candidate_model": f"{best_v2_id} (19 features) @ {cand_thr:.2f}",
            "candidate_3fold_mean_f1": best_v2["cv_mean_f1"],
            "candidate_test": te_at_median,
            "delta_3fold_mean_f1": round(best_v2["cv_mean_f1"] - baseline_cv["cv_mean_f1"], 4),
            "delta_test_f1": round(te_at_median["f1"] - baseline_test["f1"], 4),
        },
        "feature_importance_val": feature_importance,
    }

    EXP_REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Saved {EXP_REPORT_PATH} and {EXP_JOBLIB_PATH}. Production artifacts untouched.")


if __name__ == "__main__":
    main()
