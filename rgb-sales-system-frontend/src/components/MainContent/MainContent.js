import React from "react";
import TodaySales from "../../pages/TodaySales";
import HistorySales from "../../pages/HistorySales";
import PartySales from "../../pages/PartySales";
import { canManageStaffing } from "../../roles";
import Inventory from "../../pages/Inventory";
import Team from "../../pages/Team";
import Schedule from "../../pages/Schedule";
import TimeClock from "../../pages/TimeClock";
import Activity from "../../pages/Activity";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import "./MainContent.css";

function MainContent({
  user, globalTodaySales,
  setGlobalTodaySales
}) {
  const { key } = useLocation();
  return (
    <main className="main-content">
      <Routes>
        <Route path="/" element={<TodaySales globalTodaySales={globalTodaySales} setGlobalTodaySales={setGlobalTodaySales} />} />
        <Route path="/time" element={<TimeClock user={user} />} />
        <Route path="/schedule" element={<Schedule user={user} />} />
        <Route path="/history-sales" element={<HistorySales />} />
        <Route path="/party-sales" element={<PartySales key={key} />} />
        {canManageStaffing(user.role) &&
          <Route path="/inventory" element={<Inventory key={globalTodaySales.length} />} />}
        {user.role === "admin" && <>
          <Route path="/team" element={<Team user={user} />} />
          <Route path="/audit" element={<Activity />} />
        </>}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </main>
  );
}

export default MainContent;
