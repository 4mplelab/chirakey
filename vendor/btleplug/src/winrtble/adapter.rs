// btleplug Source Code File
//
// Copyright 2020 Nonpolynomial Labs LLC. All rights reserved.
//
// Licensed under the BSD 3-Clause license. See LICENSE file in the project root
// for full license information.
//
// Some portions of this file are taken and/or modified from Rumble
// (https://github.com/mwylde/rumble), using a dual MIT/Apache License under the
// following copyright:
//
// Copyright (c) 2014 The Rust Project Developers

use super::{ble::watcher::BLEWatcher, peripheral::Peripheral, peripheral::PeripheralId, utils};
use crate::{
    api::{BDAddr, Central, CentralEvent, CentralState, ScanFilter},
    common::adapter_manager::AdapterManager,
    Error, Result,
};
use async_trait::async_trait;
use futures::stream::Stream;
use std::convert::{TryFrom, TryInto};
use std::fmt::{self, Debug, Formatter};
use std::future::IntoFuture;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use uuid::Uuid;
use windows::{
    core::HSTRING,
    Devices::Bluetooth::{
        BluetoothCacheMode, BluetoothConnectionStatus, BluetoothLEDevice,
        GenericAttributeProfile::GattCommunicationStatus,
    },
    Devices::Enumeration::DeviceInformation,
    Devices::Radios::{Radio, RadioState},
    Foundation::TypedEventHandler,
};

/// Implementation of [api::Central](crate::api::Central).
#[derive(Clone)]
pub struct Adapter {
    watcher: Arc<Mutex<BLEWatcher>>,
    manager: Arc<AdapterManager<Peripheral>>,
    radio: Radio,
}

// https://github.com/microsoft/windows-rs/blob/master/crates/libs/windows/src/Windows/Devices/Radios/mod.rs
fn get_central_state(radio: &Radio) -> CentralState {
    let state = radio.State().unwrap_or(RadioState::Unknown);
    match state {
        RadioState::On => CentralState::PoweredOn,
        RadioState::Off => CentralState::PoweredOff,
        _ => CentralState::Unknown,
    }
}

impl Adapter {
    pub(crate) fn new(radio: Radio) -> Result<Self> {
        let watcher = Arc::new(Mutex::new(BLEWatcher::new()?));
        let manager = Arc::new(AdapterManager::default());

        let radio_clone = radio.clone();
        let manager_clone = manager.clone();
        let handler = TypedEventHandler::new(move |_sender, _args| {
            let state = get_central_state(&radio_clone);
            manager_clone.emit(CentralEvent::StateUpdate(state.into()));
            Ok(())
        });
        if let Err(err) = radio.StateChanged(&handler) {
            eprintln!("radio.StateChanged error: {}", err);
        }

        Ok(Adapter {
            watcher,
            manager,
            radio,
        })
    }

    /// Register LE devices the OS is connected to (a keyboard paired as HID stops
    /// advertising) whose GATT database offers one of `services`. Empty returns none.
    pub async fn retrieve_connected_peripherals(
        &self,
        services: Vec<Uuid>,
    ) -> Result<Vec<Peripheral>> {
        if services.is_empty() {
            return Ok(Vec::new());
        }
        let winrt_error = |e: windows::core::Error| Error::Other(format!("{:?}", e).into());
        let selector =
            BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected)
                .map_err(winrt_error)?;
        // Collect the ids first: the collection's iterator cannot be held across an await.
        let ids: Vec<HSTRING> = DeviceInformation::FindAllAsyncAqsFilter(&selector)
            .map_err(winrt_error)?
            .into_future()
            .await
            .map_err(winrt_error)?
            .into_iter()
            .filter_map(|info| info.Id().ok())
            .collect();
        let mut found = Vec::new();
        for id in ids {
            // One unreadable device must not hide the others.
            let Ok(op) = BluetoothLEDevice::FromIdAsync(&id) else { continue };
            let Ok(device) = op.into_future().await else { continue };
            let offered = Self::gatt_services(&device).await;
            let address = device.BluetoothAddress().ok().and_then(|a| BDAddr::try_from(a).ok());
            let name = device.Name().ok().map(|name| name.to_string());
            let _ = device.Close();
            let (Some(address), true) = (address, offered.iter().any(|uuid| services.contains(uuid))) else {
                continue;
            };
            let peripheral = match self.manager.peripheral(&address.into()) {
                Some(peripheral) => peripheral,
                None => {
                    let peripheral = Peripheral::new(Arc::downgrade(&self.manager), address);
                    self.manager.add_peripheral(peripheral.clone());
                    self.manager.emit(CentralEvent::DeviceDiscovered(address.into()));
                    peripheral
                }
            };
            peripheral.update_known(name, &offered);
            found.push(peripheral);
        }
        Ok(found)
    }

    /// Service UUIDs from the OS cache, or from the device when nothing is cached yet.
    async fn gatt_services(device: &BluetoothLEDevice) -> Vec<Uuid> {
        for mode in [BluetoothCacheMode::Cached, BluetoothCacheMode::Uncached] {
            let Ok(op) = device.GetGattServicesWithCacheModeAsync(mode) else { continue };
            let Ok(result) = op.into_future().await else { continue };
            if result.Status().ok() != Some(GattCommunicationStatus::Success) {
                continue;
            }
            let Ok(list) = result.Services() else { continue };
            let uuids: Vec<Uuid> = list
                .into_iter()
                .filter_map(|service| {
                    let uuid = service.Uuid().ok().map(|guid| utils::to_uuid(&guid));
                    let _ = service.Close();
                    uuid
                })
                .collect();
            if !uuids.is_empty() {
                return uuids;
            }
        }
        Vec::new()
    }
}

impl Debug for Adapter {
    fn fmt(&self, f: &mut Formatter) -> fmt::Result {
        f.debug_struct("Adapter")
            .field("manager", &self.manager)
            .finish()
    }
}

#[async_trait]
impl Central for Adapter {
    type Peripheral = Peripheral;

    async fn events(&self) -> Result<Pin<Box<dyn Stream<Item = CentralEvent> + Send>>> {
        Ok(self.manager.event_stream())
    }

    async fn start_scan(&self, filter: ScanFilter) -> Result<()> {
        let watcher = self.watcher.lock().map_err(Into::<Error>::into)?;
        let manager = self.manager.clone();
        watcher.start(
            filter,
            Box::new(move |args| {
                let bluetooth_address = args.BluetoothAddress()?;
                let address: BDAddr = bluetooth_address.try_into().unwrap();
                if let Some(mut entry) = manager.peripheral_mut(&address.into()) {
                    entry.value_mut().update_properties(args);
                    manager.emit(CentralEvent::DeviceUpdated(address.into()));
                } else {
                    let peripheral = Peripheral::new(Arc::downgrade(&manager), address);
                    peripheral.update_properties(args);
                    manager.add_peripheral(peripheral);
                    manager.emit(CentralEvent::DeviceDiscovered(address.into()));
                }
                Ok(())
            }),
        )
    }

    async fn stop_scan(&self) -> Result<()> {
        let watcher = self.watcher.lock().map_err(Into::<Error>::into)?;
        watcher.stop()?;
        Ok(())
    }

    async fn peripherals(&self) -> Result<Vec<Peripheral>> {
        Ok(self.manager.peripherals())
    }

    async fn peripheral(&self, id: &PeripheralId) -> Result<Peripheral> {
        self.manager.peripheral(id).ok_or(Error::DeviceNotFound)
    }

    async fn add_peripheral(&self, _address: &PeripheralId) -> Result<Peripheral> {
        Err(Error::NotSupported(
            "Can't add a Peripheral from a BDAddr".to_string(),
        ))
    }

    async fn adapter_info(&self) -> Result<String> {
        // TODO: Get information about the adapter.
        Ok("WinRT".to_string())
    }

    async fn adapter_state(&self) -> Result<CentralState> {
        Ok(get_central_state(&self.radio))
    }
}
